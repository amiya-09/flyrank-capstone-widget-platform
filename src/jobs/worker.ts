import type { ClaimedJob, JobRepository } from '../repositories/job.repository';

// What to do for one job type.
export interface JobHandler {
  // Throw to signal failure; the worker retries later or gives up.
  run(job: ClaimedJob): Promise<void>;
  // Called once, after the last attempt failed.
  onGiveUp?(job: ClaimedJob, error: string): Promise<void>;
}

export interface WorkerOptions {
  jobs: JobRepository;
  handlers: Record<string, JobHandler>;
  // Total tries, including the first. Default 3.
  maxAttempts?: number;
  // Wait before retry 1, 2, ... in seconds. Default 10 s, 1 min, 5 min.
  backoffSeconds?: number[];
  batchSize?: number;
  // A "running" job older than this is treated as abandoned (its worker crashed). Default 5 min.
  staleAfterSeconds?: number;
  log?: (line: string) => void;
}

export interface JobWorker {
  // One pass: claim due jobs and run them. Returns how many jobs it handled.
  runOnce(): Promise<number>;
  // Poll every intervalMs until stop() is called.
  start(intervalMs: number): void;
  // Stops polling and waits for the pass in progress to finish (for a clean shutdown).
  stop(): Promise<void>;
}

function reasonOf(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message.split('\n')[0]?.slice(0, 300) || 'unknown error';
}

export function createJobWorker(options: WorkerOptions): JobWorker {
  const { jobs, handlers } = options;
  const maxAttempts = options.maxAttempts ?? 3;
  const backoff = options.backoffSeconds ?? [10, 60, 300];
  const batchSize = options.batchSize ?? 10;
  const staleAfterSeconds = options.staleAfterSeconds ?? 300;
  const log = options.log ?? ((line: string) => console.log(line));

  let timer: NodeJS.Timeout | undefined;
  let current: Promise<number> | undefined;

  async function handle(job: ClaimedJob): Promise<void> {
    const label = `job ${job.id} ${job.type}`;
    const handler = handlers[job.type];
    try {
      if (!handler) throw new Error(`no handler for job type "${job.type}"`);
      await handler.run(job);
      await jobs.markDone(job.id);
      log(`${label}: done (attempt ${job.attempts}/${maxAttempts})`);
    } catch (err) {
      const reason = reasonOf(err);
      if (job.attempts >= maxAttempts) {
        await jobs.markFailed(job.id, reason);
        log(`${label}: failed (attempt ${job.attempts}/${maxAttempts}): ${reason}; giving up`);
        try {
          await handler?.onGiveUp?.(job, reason);
        } catch (hookErr) {
          log(`${label}: onGiveUp failed: ${reasonOf(hookErr)}`);
        }
        return;
      }
      const delay = backoff[Math.min(job.attempts - 1, backoff.length - 1)] ?? 60;
      await jobs.retryLater(job.id, delay, reason);
      log(`${label}: failed (attempt ${job.attempts}/${maxAttempts}): ${reason}; retrying in ${delay}s`);
    }
  }

  async function runOnce(): Promise<number> {
    const claimed = await jobs.claimDue(batchSize, staleAfterSeconds);
    // One at a time: email is slow but our volume is small, and it keeps the order simple.
    for (const job of claimed) {
      await handle(job);
    }
    return claimed.length;
  }

  // A failing pass (for example the database is briefly down) is logged and tried again
  // on the next tick. It never crashes the API.
  async function tick(): Promise<void> {
    if (current) return; // previous pass still running
    current = runOnce();
    try {
      await current;
    } catch (err) {
      log(`job worker: pass failed: ${reasonOf(err)}`);
    } finally {
      current = undefined;
    }
  }

  return {
    runOnce,
    start(intervalMs) {
      if (timer) return;
      timer = setInterval(() => void tick(), intervalMs);
      timer.unref(); // never keeps the process alive on its own
    },
    async stop() {
      if (timer) clearInterval(timer);
      timer = undefined;
      await current?.catch(() => undefined);
    },
  };
}

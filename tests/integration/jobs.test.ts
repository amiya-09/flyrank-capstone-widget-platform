import request from 'supertest';
import type { Email, EmailSender } from '../../src/email/emailSender';
import { createJobWorker } from '../../src/jobs/worker';
import { createJobRepository } from '../../src/repositories/job.repository';
import { CONFIRMATION_EMAIL, createConfirmationEmailHandler } from '../../src/services/notification.service';
import { disconnectDatabase, prisma, resetDatabase } from '../helpers/db';
import { registerOwner, type TestOwner } from '../helpers/owners';
import { buildTestApp } from '../helpers/testApp';

const { app } = buildTestApp();

// An email sender we control: records what was sent, or fails while `down` is true.
class FakeEmailSender implements EmailSender {
  down = false;
  readonly sent: Email[] = [];
  async send(email: Email): Promise<void> {
    if (this.down) throw new Error('SMTP connection refused');
    this.sent.push(email);
  }
}

let email: FakeEmailSender;
let logs: string[];
let owner: TestOwner;
let widgetId: string;

function makeWorker(sender: EmailSender = email) {
  return createJobWorker({
    jobs: createJobRepository(prisma),
    handlers: { [CONFIRMATION_EMAIL]: createConfirmationEmailHandler({ prisma, email: sender }) },
    log: (line) => logs.push(line),
  });
}

async function createWidget(fields: unknown[], type = 'signup_form'): Promise<string> {
  const res = await request(app).post('/widgets').set(owner.auth).send({ type, title: 'Sweet Crumbs list', buttonText: 'Go', fields });
  if (res.status !== 201) throw new Error(`createWidget failed: ${JSON.stringify(res.body)}`);
  return res.body.widget.id;
}

function submit(data: Record<string, string> = { email: 'visitor@example.com' }, id = widgetId, headers: Record<string, string> = {}) {
  return request(app).post(`/submissions/${id}`).set(headers).send({ data });
}

// Skips the backoff wait so the next pass retries straight away.
async function makeJobsDue(): Promise<void> {
  await prisma.$executeRaw`UPDATE "Job" SET "runAt" = (now() AT TIME ZONE 'UTC') - interval '1 second' WHERE status = 'pending'`;
}

async function state(submissionId: string) {
  const row = await prisma.submission.findUniqueOrThrow({
    where: { id: submissionId },
    select: { notificationStatus: true, jobs: { select: { status: true, attempts: true, lastError: true, runAt: true } } },
  });
  return { notificationStatus: row.notificationStatus, job: row.jobs[0] };
}

beforeEach(async () => {
  await resetDatabase();
  email = new FakeEmailSender();
  logs = [];
  owner = await registerOwner(app, 'owner@sweetcrumbs.test');
  widgetId = await createWidget([{ name: 'email', label: 'Email', kind: 'email', required: true }]);
});
afterAll(disconnectDatabase);

describe('saving a submission queues its email', () => {
  it('stores the submission with notificationStatus pending and one pending job, before any email is sent', async () => {
    const res = await submit();

    expect(res.status).toBe(201);
    expect(await state(res.body.submission.id)).toMatchObject({
      notificationStatus: 'pending',
      job: { status: 'pending', attempts: 0, lastError: null },
    });
    expect(email.sent).toEqual([]);
  });

  it('a repeat with the same Idempotency-Key does not queue a second email', async () => {
    const key = { 'Idempotency-Key': 'jobs-test-key-0001' };
    await submit(undefined, widgetId, key).expect(201);
    await submit(undefined, widgetId, key).expect(201);

    expect(await prisma.job.count()).toBe(1);
  });

  it('honeypot hits and invalid submissions queue nothing', async () => {
    await submit({ email: 'bot@spam.example', _hp: 'x' }).expect(201);
    await submit({ email: 'nope' }).expect(400);

    expect(await prisma.job.count()).toBe(0);
  });

  it('deleting the widget deletes its submissions and their jobs', async () => {
    await submit().expect(201);
    await request(app).delete(`/widgets/${widgetId}`).set(owner.auth).expect(204);

    expect(await prisma.job.count()).toBe(0);
  });
});

describe('the worker sends the email', () => {
  it('sends to the address from the form and marks the submission sent', async () => {
    const res = await submit({ email: 'visitor@example.com' });

    expect(await makeWorker().runOnce()).toBe(1);

    expect(email.sent).toEqual([
      expect.objectContaining({ to: 'visitor@example.com', subject: 'Thanks for signing up: Sweet Crumbs list' }),
    ]);
    expect(await state(res.body.submission.id)).toMatchObject({ notificationStatus: 'sent', job: { status: 'done', attempts: 1 } });
    expect(logs).toEqual([expect.stringMatching(/^job \S+ confirmation_email: done \(attempt 1\/3\)$/)]);
  });

  it('a form without an email field is marked skipped and nothing is sent', async () => {
    const ctaWidget = await createWidget([{ name: 'name', label: 'Name', kind: 'text', required: true }], 'cta');
    const res = await submit({ name: 'Riya' }, ctaWidget);

    await makeWorker().runOnce();

    expect(email.sent).toEqual([]);
    expect(await state(res.body.submission.id)).toMatchObject({ notificationStatus: 'skipped', job: { status: 'done' } });
  });

  it('does nothing when there are no due jobs', async () => {
    expect(await makeWorker().runOnce()).toBe(0);
  });
});

describe('a failing email never affects the submission', () => {
  it('email down: the submission is stored (201) and the job is retried later, 10 s first', async () => {
    email.down = true;
    const res = await submit();
    expect(res.status).toBe(201);

    await makeWorker().runOnce();

    const after = await state(res.body.submission.id);
    expect(after).toMatchObject({
      notificationStatus: 'pending',
      job: { status: 'pending', attempts: 1, lastError: 'SMTP connection refused' },
    });
    const waitMs = after.job!.runAt.getTime() - Date.now();
    expect(waitMs).toBeGreaterThan(5_000);
    expect(waitMs).toBeLessThanOrEqual(10_000);
    expect(logs).toEqual([
      expect.stringMatching(/confirmation_email: failed \(attempt 1\/3\): SMTP connection refused; retrying in 10s$/),
    ]);
    expect(await prisma.submission.count()).toBe(1);
  });

  it('a job that is not due yet is left alone', async () => {
    email.down = true;
    await submit();
    const worker = makeWorker();
    await worker.runOnce();

    expect(await worker.runOnce()).toBe(0);
  });

  it('after 3 failed tries it gives up: job failed, notificationStatus failed, submission still there', async () => {
    email.down = true;
    const res = await submit();
    const worker = makeWorker();

    await worker.runOnce();
    await makeJobsDue();
    await worker.runOnce();
    await makeJobsDue();
    await worker.runOnce();

    expect(await state(res.body.submission.id)).toMatchObject({
      notificationStatus: 'failed',
      job: { status: 'failed', attempts: 3, lastError: 'SMTP connection refused' },
    });
    expect(logs.map((l) => l.replace(/^job \S+ /, ''))).toEqual([
      'confirmation_email: failed (attempt 1/3): SMTP connection refused; retrying in 10s',
      'confirmation_email: failed (attempt 2/3): SMTP connection refused; retrying in 60s',
      'confirmation_email: failed (attempt 3/3): SMTP connection refused; giving up',
    ]);
    // A failed job is never picked up again.
    await makeJobsDue();
    expect(await worker.runOnce()).toBe(0);
    expect(await prisma.submission.findUnique({ where: { id: res.body.submission.id } })).not.toBeNull();
  });

  it('every try of the same email carries the same idempotency key (the job id), so a provider can drop duplicates', async () => {
    const keys: string[] = [];
    let failNext = true;
    const flaky: EmailSender = {
      async send(message) {
        keys.push(message.idempotencyKey);
        if (failNext) {
          failNext = false;
          throw new Error('timed out after sending');
        }
      },
    };
    await submit({ email: 'a@example.com' });
    await submit({ email: 'b@example.com' });
    const worker = makeWorker(flaky);

    await worker.runOnce(); // first email fails, second is sent
    await makeJobsDue();
    await worker.runOnce(); // first email retried

    const jobIds = (await prisma.job.findMany({ select: { id: true } })).map((j) => `confirmation-email-${j.id}`);
    expect(keys).toHaveLength(3);
    expect(keys[2]).toBe(keys[0]); // the retry reuses the first try's key
    expect(keys[1]).not.toBe(keys[0]); // a different email gets a different key
    expect(new Set(keys)).toEqual(new Set(jobIds));
  });

  it('email comes back: fails once, then is sent on the retry', async () => {
    email.down = true;
    const res = await submit();
    const worker = makeWorker();
    await worker.runOnce();

    email.down = false;
    await makeJobsDue();
    await worker.runOnce();

    expect(email.sent).toHaveLength(1);
    expect(await state(res.body.submission.id)).toMatchObject({ notificationStatus: 'sent', job: { status: 'done', attempts: 2 } });
  });

  it('a bug in one job does not stop the others in the same pass', async () => {
    const first = await submit({ email: 'boom@example.com' });
    const second = await submit({ email: 'fine@example.com' });
    const picky: EmailSender = {
      async send(message) {
        if (message.to.startsWith('boom')) throw new Error('unexpected bug');
        email.sent.push(message);
      },
    };

    expect(await makeWorker(picky).runOnce()).toBe(2);

    expect((await state(first.body.submission.id)).job).toMatchObject({ status: 'pending', lastError: 'unexpected bug' });
    expect(await state(second.body.submission.id)).toMatchObject({ notificationStatus: 'sent' });
  });
});

describe('several workers', () => {
  it('four workers running at the same time never send the same email twice (SKIP LOCKED)', async () => {
    // 40 queued emails, written straight to the database so the test is quick.
    await submit({ email: 'seed@example.com' }).expect(201);
    const seed = await prisma.submission.findFirstOrThrow();
    await prisma.job.deleteMany();
    await prisma.job.createMany({ data: Array.from({ length: 40 }, () => ({ type: CONFIRMATION_EMAIL, submissionId: seed.id })) });

    const sendsPerJob = new Map<string, number>();
    const workers = Array.from({ length: 4 }, () =>
      createJobWorker({
        jobs: createJobRepository(prisma),
        batchSize: 5,
        log: () => {},
        handlers: {
          [CONFIRMATION_EMAIL]: {
            async run(job) {
              sendsPerJob.set(job.id, (sendsPerJob.get(job.id) ?? 0) + 1);
              await new Promise((resolve) => setTimeout(resolve, 2));
            },
          },
        },
      }),
    );
    // All four claim at the same moment, over and over, until the queue is empty.
    for (;;) {
      const handled = await Promise.all(workers.map((w) => w.runOnce()));
      if (handled.every((n) => n === 0)) break;
    }

    expect(sendsPerJob.size).toBe(40);
    expect([...sendsPerJob.values()].every((n) => n === 1)).toBe(true);
    expect(await prisma.job.count({ where: { status: 'done' } })).toBe(40);
  });

  it('a job left "running" by a crashed worker is picked up again after the lock goes stale', async () => {
    const res = await submit();
    await prisma.$executeRaw`UPDATE "Job" SET status = 'running', attempts = 1, "lockedAt" = (now() AT TIME ZONE 'UTC') - interval '10 minutes'`;

    expect(await makeWorker().runOnce()).toBe(1);

    expect(await state(res.body.submission.id)).toMatchObject({ notificationStatus: 'sent', job: { status: 'done', attempts: 2 } });
  });

  it('a job another worker claimed a moment ago is left alone', async () => {
    await submit();
    await prisma.$executeRaw`UPDATE "Job" SET status = 'running', attempts = 1, "lockedAt" = (now() AT TIME ZONE 'UTC')`;

    expect(await makeWorker().runOnce()).toBe(0);
  });
});

describe('start and stop', () => {
  it('polls on its own and stops cleanly', async () => {
    const res = await submit();
    const worker = makeWorker();

    worker.start(20);
    for (let i = 0; i < 100 && email.sent.length === 0; i++) await new Promise((r) => setTimeout(r, 20));
    await worker.stop();

    expect(email.sent).toHaveLength(1);
    expect((await state(res.body.submission.id)).notificationStatus).toBe('sent');
  });
});

import type { PrismaClient } from '@prisma/client';

export interface ClaimedJob {
  id: string;
  type: string;
  submissionId: string;
  // Including this run (1 on the first try).
  attempts: number;
}

// Database access for the background job queue.
//
// Times are compared with Postgres's own clock, in UTC (Prisma stores timestamps as UTC
// without a time zone), so several API servers never disagree about what is "due".
export interface JobRepository {
  // Picks up to `limit` due jobs and marks them running, in one statement.
  // FOR UPDATE SKIP LOCKED: rows another worker is claiming right now are skipped, not waited
  // for, so two workers never get the same job. A job stuck in "running" for longer than
  // staleAfterSeconds (its worker crashed) is picked up again.
  claimDue(limit: number, staleAfterSeconds: number): Promise<ClaimedJob[]>;
  markDone(id: string): Promise<void>;
  // Back to pending, not before `delaySeconds` from now.
  retryLater(id: string, delaySeconds: number, error: string): Promise<void>;
  markFailed(id: string, error: string): Promise<void>;
}

export function createJobRepository(prisma: PrismaClient): JobRepository {
  return {
    claimDue: (limit, staleAfterSeconds) =>
      prisma.$queryRaw<ClaimedJob[]>`
        UPDATE "Job"
        SET status = 'running',
            "lockedAt" = (now() AT TIME ZONE 'UTC'),
            attempts = attempts + 1,
            "updatedAt" = (now() AT TIME ZONE 'UTC')
        WHERE id IN (
          SELECT id FROM "Job"
          WHERE (status = 'pending' AND "runAt" <= (now() AT TIME ZONE 'UTC'))
             OR (status = 'running' AND "lockedAt" < (now() AT TIME ZONE 'UTC') - make_interval(secs => ${staleAfterSeconds}))
          ORDER BY "runAt"
          LIMIT ${limit}
          FOR UPDATE SKIP LOCKED
        )
        RETURNING id, type, "submissionId", attempts`,

    markDone: async (id) => {
      await prisma.job.update({ where: { id }, data: { status: 'done', lockedAt: null, lastError: null } });
    },

    retryLater: async (id, delaySeconds, error) => {
      await prisma.$executeRaw`
        UPDATE "Job"
        SET status = 'pending',
            "lockedAt" = NULL,
            "lastError" = ${error},
            "runAt" = (now() AT TIME ZONE 'UTC') + make_interval(secs => ${delaySeconds}),
            "updatedAt" = (now() AT TIME ZONE 'UTC')
        WHERE id = ${id}`;
    },

    markFailed: async (id, error) => {
      await prisma.job.update({ where: { id }, data: { status: 'failed', lockedAt: null, lastError: error } });
    },
  };
}

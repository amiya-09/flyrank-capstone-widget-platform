import type { Prisma, PrismaClient, Submission } from '@prisma/client';

export interface NewSubmission {
  widgetId: string;
  data: Prisma.InputJsonValue;
  ipAddress: string;
  idempotencyKey: string | null;
  requestHash: string;
  country: string | null;
  city: string | null;
  geoSource: string | null;
}

// The only code that writes the Submission table from the public side.
export interface SubmissionRepository {
  create(data: NewSubmission): Promise<Submission>;
  findByIdempotencyKey(widgetId: string, idempotencyKey: string): Promise<Submission | null>;
}

export function createSubmissionRepository(prisma: PrismaClient): SubmissionRepository {
  return {
    create: (data) => prisma.submission.create({ data }),
    findByIdempotencyKey: (widgetId, idempotencyKey) =>
      prisma.submission.findUnique({ where: { widgetId_idempotencyKey: { widgetId, idempotencyKey } } }),
  };
}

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
    // The submission and its confirmation-email job are written together (one transaction):
    // there is never a saved submission without its job, or a job without its submission.
    create: (data) =>
      prisma.submission.create({ data: { ...data, jobs: { create: { type: 'confirmation_email' } } } }),
    findByIdempotencyKey: (widgetId, idempotencyKey) =>
      prisma.submission.findUnique({ where: { widgetId_idempotencyKey: { widgetId, idempotencyKey } } }),
  };
}

import { createHash } from 'node:crypto';
import { Prisma, type Submission } from '@prisma/client';
import type { GeoLookup } from '../geo/types';
import { HttpError } from '../lib/httpError';
import type { SubmissionRepository } from '../repositories/submission.repository';

export interface SubmitInput {
  widgetId: string;
  data: Record<string, string>;
  ipAddress: string;
  idempotencyKey: string | null;
}

export interface SubmitResult {
  submission: { id: string; createdAt: Date };
  // true when this was a repeat of an earlier send with the same Idempotency-Key.
  replayed: boolean;
}

export interface SubmissionService {
  submit(input: SubmitInput): Promise<SubmitResult>;
}

// A fingerprint of what was submitted. Keys are sorted so {a,b} and {b,a} match.
function fingerprint(data: Record<string, string>): string {
  const sorted = Object.keys(data)
    .sort()
    .map((key) => [key, data[key]]);
  return createHash('sha256').update(JSON.stringify(sorted)).digest('hex');
}

function result(submission: Submission, replayed: boolean): SubmitResult {
  return { submission: { id: submission.id, createdAt: submission.createdAt }, replayed };
}

export function createSubmissionService(deps: { submissions: SubmissionRepository; geo: GeoLookup }): SubmissionService {
  const { submissions, geo } = deps;

  // Same key seen before: same data means it's a repeat (answer as before);
  // different data means the key was reused by mistake.
  function replayOrReject(existing: Submission, requestHash: string): SubmitResult {
    if (existing.requestHash !== requestHash) {
      throw new HttpError(
        422,
        'IDEMPOTENCY_KEY_REUSED',
        'This Idempotency-Key was already used with different data',
      );
    }
    return result(existing, true);
  }

  return {
    async submit(input) {
      const requestHash = fingerprint(input.data);

      if (input.idempotencyKey) {
        const existing = await submissions.findByIdempotencyKey(input.widgetId, input.idempotencyKey);
        if (existing) return replayOrReject(existing, requestHash);
      }

      // Country and city from the visitor IP. Never throws: if every provider fails,
      // they stay null and the submission is saved anyway. Replays (above) skip this.
      const location = await geo.locate(input.ipAddress);

      try {
        const created = await submissions.create({
          widgetId: input.widgetId,
          data: input.data,
          ipAddress: input.ipAddress,
          idempotencyKey: input.idempotencyKey,
          requestHash,
          country: location.country,
          city: location.city,
          geoSource: location.source,
        });
        return result(created, false);
      } catch (err) {
        // Two copies with the same key arrived at the same instant and both passed the lookup.
        // The unique index let only one insert win; this one answers with the winner's row.
        if (
          input.idempotencyKey &&
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2002'
        ) {
          const winner = await submissions.findByIdempotencyKey(input.widgetId, input.idempotencyKey);
          if (winner) return replayOrReject(winner, requestHash);
        }
        throw err;
      }
    },
  };
}

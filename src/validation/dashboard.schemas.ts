import { z } from 'zod';

// One query value, not a list: "?limit=5&limit=6" is refused instead of guessed at.
const single = z.string({ error: 'Send this once, as a single value' });

// A whole number written with digits only ("20", not "2e1" or "20.0"), between min and max.
function wholeNumber(min: number, max: number) {
  return single
    .regex(/^\d{1,4}$/, 'Must be a whole number')
    .transform(Number)
    .pipe(z.number().min(min, `Must be at least ${min}`).max(max, `Must be at most ${max}`));
}

// GET /widgets/:id/submissions?limit=20&cursor=<nextCursor from the previous page>
export const listSubmissionsQuerySchema = z
  .object({
    limit: wholeNumber(1, 100).optional(),
    cursor: single.max(200).optional(),
  })
  .strict();

// GET /dashboard/stats?days=30
export const statsQuerySchema = z
  .object({
    days: wholeNumber(7, 90).optional(),
  })
  .strict();

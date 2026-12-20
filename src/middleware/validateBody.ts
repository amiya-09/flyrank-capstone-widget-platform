import type { RequestHandler } from 'express';
import type { z } from 'zod';

// Checks req.body against a Zod schema before the route runs.
// Bad input becomes a 400 with a list of what is wrong; good input replaces req.body
// with the cleaned-up version (trimmed, lowercased, unknown fields removed).
export function validateBody(schema: z.ZodType): RequestHandler {
  return (req, res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request body is invalid',
          details: result.error.issues.map((issue) => ({
            // For unknown fields (e.g. someone sending "ownerId"), name the field itself.
            field:
              issue.code === 'unrecognized_keys'
                ? [...issue.path, issue.keys.join(', ')].join('.')
                : issue.path.join('.'),
            message: issue.message,
          })),
        },
      });
      return;
    }
    req.body = result.data;
    next();
  };
}

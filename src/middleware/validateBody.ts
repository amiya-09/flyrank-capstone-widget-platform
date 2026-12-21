import type { RequestHandler } from 'express';
import type { z } from 'zod';
import { HttpError, type ErrorDetail } from '../lib/httpError';

// Turns Zod's issues into our { field, message } list.
export function toErrorDetails(issues: z.core.$ZodIssue[]): ErrorDetail[] {
  return issues.map((issue) => ({
    // For unknown fields (e.g. someone sending "ownerId"), name the field itself.
    field:
      issue.code === 'unrecognized_keys' ? [...issue.path, issue.keys.join(', ')].join('.') : issue.path.join('.'),
    message: issue.message,
  }));
}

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
          details: toErrorDetails(result.error.issues),
        },
      });
      return;
    }
    req.body = result.data;
    next();
  };
}

// Checks the query string (?limit=20&...) against a Zod schema and returns the clean values.
// Express 5 doesn't let us replace req.query, so routes call this and use what it returns.
export function parseQuery<T extends z.ZodType>(schema: T, query: unknown): z.infer<T> {
  const result = schema.safeParse(query);
  if (!result.success) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Query string is invalid', toErrorDetails(result.error.issues));
  }
  return result.data;
}

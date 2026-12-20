import type { NextFunction, Request, Response } from 'express';
import { HttpError } from '../lib/httpError';

// express.json() marks its own errors with a `type` field.
interface BodyParserError extends Error {
  type?: string;
}

// The last stop for every error. Client mistakes become clean 4xx JSON;
// anything unexpected becomes a generic 500 without leaking internals.
export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  // Express only treats a middleware as an error handler if it takes 4 arguments.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _next: NextFunction,
): void {
  if (err instanceof HttpError) {
    const details = err.details ? { details: err.details } : {};
    res.status(err.status).json({ error: { code: err.code, message: err.message, ...details } });
    return;
  }

  const type = (err as BodyParserError | undefined)?.type;
  if (type === 'entity.parse.failed') {
    res.status(400).json({ error: { code: 'MALFORMED_JSON', message: 'Request body is not valid JSON' } });
    return;
  }
  if (type === 'entity.too.large') {
    res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' } });
    return;
  }

  console.error('Unhandled error:', err instanceof Error ? err.message : err);
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' } });
}

import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { getPublicWidget } from './publicWidget';

// The hidden form field the widget adds. Real visitors never see it, so it stays empty;
// bots that fill in every input fill it in too. Widget field names must start with a
// letter (see widget.schemas.ts), so no real field can ever be called this.
export const HONEYPOT_FIELD = '_hp';

function isFilled(value: unknown): boolean {
  return value !== undefined && value !== null && value !== '';
}

// Runs after the body is read and before validation.
// Filled in: answer exactly like a real success (201, same shape, a fresh id and time),
// store nothing, and don't say why. Any difference would teach the bot what to avoid.
// Empty: remove the field so the per-widget validation never sees it.
export const honeypot: RequestHandler = (req, res, next) => {
  const data: unknown = (req.body as { data?: unknown } | undefined)?.data;
  if (typeof data !== 'object' || data === null || !(HONEYPOT_FIELD in data)) {
    next();
    return;
  }

  const fields = data as Record<string, unknown>;
  if (isFilled(fields[HONEYPOT_FIELD])) {
    // Only the widget id: never the submitted values, which may hold personal data.
    console.warn(`[spam] honeypot triggered widget=${getPublicWidget(res).id}`);
    res.status(201).json({ submission: { id: randomUUID(), createdAt: new Date().toISOString() } });
    return;
  }

  delete fields[HONEYPOT_FIELD];
  next();
};

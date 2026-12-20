import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { HttpError } from '../lib/httpError';
import { getPublicWidget, widgetCors } from './publicWidget';

export interface RateLimitSettings {
  // Submissions one visitor IP may send per minute (across all widgets).
  perIpPerMinute: number;
  // Submissions one widget may receive per minute (from everyone together).
  perWidgetPerMinute: number;
}

const WINDOW_MS = 60_000;

const shared = {
  windowMs: WINDOW_MS,
  // RateLimit and RateLimit-Policy headers (IETF draft 8), plus Retry-After on a 429.
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  // The browser's "may I?" check (OPTIONS) is free; only real sends count.
  skip: (req) => req.method === 'OPTIONS',
  validate: {
    // We ignore X-Forwarded-For on purpose unless TRUST_PROXY is set (a visitor can fake it),
    // so a request carrying it is not a misconfiguration.
    xForwardedForHeader: false,
  },
} satisfies Parameters<typeof rateLimit>[0];

// Builds fresh limiters for one app. Each app gets its own counters, so tests never share them.
//
// Counters live in this process's memory: they reset on restart and aren't shared between
// several API servers. Fine for one server; production with several would use a Redis store.
export function createSubmissionRateLimits(settings: RateLimitSettings): {
  perIp: RequestHandler;
  perWidget: RequestHandler;
} {
  // Runs first, before the widget lookup, so a flood from one IP never reaches the database.
  // Keyed by the visitor IP (express-rate-limit groups IPv6 addresses by /56 network, so one
  // machine can't dodge the limit by rotating through its own block of addresses).
  const perIp = rateLimit({
    ...shared,
    limit: settings.perIpPerMinute,
    identifier: 'per-ip',
    // The widget can only read the 429 if it carries CORS headers. The body says nothing
    // sensitive, so it's fine to send them here, before we know if the website is allowed.
    handler: (req, res, next) => {
      widgetCors(req, res, () => {
        next(new HttpError(429, 'RATE_LIMITED', 'Too many submissions from your network. Please wait a minute and try again.'));
      });
    },
  });

  // Runs after the widget lookup: only real, active widgets get a counter. Keying on the raw
  // URL id instead would let someone fill our memory by sending random ids.
  const perWidget = rateLimit({
    ...shared,
    limit: settings.perWidgetPerMinute,
    identifier: 'per-widget',
    keyGenerator: (_req, res) => `widget:${getPublicWidget(res).id}`,
    handler: (_req, _res, next) => {
      next(new HttpError(429, 'RATE_LIMITED', 'This form is getting too many submissions right now. Please try again in a minute.'));
    },
  });

  return { perIp, perWidget };
}

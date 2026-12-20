import type { Request } from 'express';

// The visitor's IP as Express sees it. req.ip only uses X-Forwarded-For when the
// "trust proxy" setting allows it (TRUST_PROXY), so by default a faked header is ignored.
export function clientIp(req: Request): string {
  const ip = req.ip ?? req.socket.remoteAddress ?? 'unknown';
  // IPv4 addresses on an IPv6 socket look like "::ffff:203.0.113.7".
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}

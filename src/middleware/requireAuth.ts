import type { Request, RequestHandler } from 'express';
import '../types/express';
import { HttpError } from '../lib/httpError';
import type { AuthService } from '../services/auth.service';

// Lets a request through only if it carries a valid "Authorization: Bearer <token>" header.
// On success, req.ownerId is set from the token. That is the ONLY place the owner id comes from:
// never from the body, the query string or the URL.
export function requireAuth(auth: Pick<AuthService, 'verifyToken'>): RequestHandler {
  return (req, res, next) => {
    const header = req.get('authorization');
    const match = header?.match(/^Bearer\s+(\S+)$/i);
    if (!match?.[1]) {
      res.set('WWW-Authenticate', 'Bearer');
      next(new HttpError(401, 'MISSING_TOKEN', 'Log in and send your token as "Authorization: Bearer <token>"'));
      return;
    }
    try {
      req.ownerId = auth.verifyToken(match[1]);
      next();
    } catch (err) {
      res.set('WWW-Authenticate', 'Bearer error="invalid_token"');
      next(err);
    }
  };
}

// For routes behind requireAuth: returns the verified owner id, or fails loudly if
// someone forgot to put requireAuth in front of the route.
export function getOwnerId(req: Request): string {
  if (!req.ownerId) {
    throw new Error('getOwnerId called on a route without requireAuth');
  }
  return req.ownerId;
}

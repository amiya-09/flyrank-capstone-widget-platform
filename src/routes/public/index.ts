import { Router } from 'express';

// PUBLIC ZONE: zero trust. Anyone on the internet can call these routes.
// CORS and rate limiting are applied here, never to the admin routes.
// Coming next: POST /submissions, GET /widgets/:id/config, GET /widget.js.
export function publicRouter(): Router {
  const router = Router();
  return router;
}

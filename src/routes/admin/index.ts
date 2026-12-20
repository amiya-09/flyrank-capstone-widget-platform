import { Router } from 'express';

// ADMIN ZONE: everything here is for logged-in widget owners only.
// Auth middleware is applied to these routes, never to the public ones.
// Coming next: /auth, /widgets (CRUD + embed snippet), /dashboard.
export function adminRouter(): Router {
  const router = Router();
  return router;
}

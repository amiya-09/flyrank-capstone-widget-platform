import { Router } from 'express';
import type { AuthService } from '../../services/auth.service';
import { authRouter } from './auth.routes';

export interface AdminDependencies {
  auth: AuthService;
}

// ADMIN ZONE: everything here is for widget owners.
// Routes that need a login put requireAuth in front of them; the public zone never uses it.
// Coming next: /widgets (CRUD + embed snippet), /dashboard.
export function adminRouter(deps: AdminDependencies): Router {
  const router = Router();
  router.use(authRouter(deps.auth));
  return router;
}

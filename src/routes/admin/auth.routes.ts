import { Router } from 'express';
import { getOwnerId, requireAuth } from '../../middleware/requireAuth';
import { validateBody } from '../../middleware/validateBody';
import type { AuthService } from '../../services/auth.service';
import { loginSchema, registerSchema } from '../../validation/auth.schemas';

// Owner accounts: sign up, log in, and "who am I".
// Register and login are open (you can't have a token before logging in); /auth/me needs one.
export function authRouter(auth: AuthService): Router {
  const router = Router();

  router.post('/auth/register', validateBody(registerSchema), async (req, res) => {
    const result = await auth.register(req.body);
    res.status(201).json(result);
  });

  router.post('/auth/login', validateBody(loginSchema), async (req, res) => {
    const result = await auth.login(req.body);
    res.status(200).json(result);
  });

  router.get('/auth/me', requireAuth(auth), async (req, res) => {
    const owner = await auth.getOwner(getOwnerId(req));
    res.status(200).json({ owner });
  });

  return router;
}

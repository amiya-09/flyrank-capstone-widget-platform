import { Router } from 'express';

// GET /health: is the API up, and can it reach the database?
// The database check is passed in so tests can fake it.
export function healthRouter(checkDatabase: () => Promise<void>): Router {
  const router = Router();

  router.get('/health', async (_req, res) => {
    try {
      await checkDatabase();
      res.status(200).json({ status: 'ok', database: 'up' });
    } catch {
      res.status(503).json({ status: 'degraded', database: 'down' });
    }
  });

  return router;
}

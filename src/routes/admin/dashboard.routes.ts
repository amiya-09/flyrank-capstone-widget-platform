import { Router } from 'express';
import { getOwnerId, requireAuth } from '../../middleware/requireAuth';
import { parseQuery } from '../../middleware/validateBody';
import type { AuthService } from '../../services/auth.service';
import type { DashboardService } from '../../services/dashboard.service';
import { listSubmissionsQuerySchema, statsQuerySchema } from '../../validation/dashboard.schemas';

// The owner's dashboard: their submissions and their numbers. Every route needs a login,
// and the owner id always comes from the token, never from the URL or query string.
export function dashboardRouter(auth: AuthService, dashboard: DashboardService): Router {
  const router = Router();
  const loggedIn = requireAuth(auth);

  // GET /widgets/:id/submissions?limit=20&cursor=...  newest first, one page at a time.
  router.get('/widgets/:id/submissions', loggedIn, async (req, res) => {
    const query = parseQuery(listSubmissionsQuerySchema, req.query);
    const page = await dashboard.listSubmissions(getOwnerId(req), String(req.params.id), query);
    res.status(200).json(page);
  });

  // GET /dashboard/stats?days=30  totals, per day, per widget, countries and email results.
  router.get('/dashboard/stats', loggedIn, async (req, res) => {
    const query = parseQuery(statsQuerySchema, req.query);
    res.status(200).json(await dashboard.stats(getOwnerId(req), query));
  });

  return router;
}

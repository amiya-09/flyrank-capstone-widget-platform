import { Router } from 'express';
import type { AuthService } from '../../services/auth.service';
import type { DashboardService } from '../../services/dashboard.service';
import type { WidgetService } from '../../services/widget.service';
import { authRouter } from './auth.routes';
import { dashboardRouter } from './dashboard.routes';
import { widgetsRouter } from './widgets.routes';

export interface AdminDependencies {
  auth: AuthService;
  widgets: WidgetService;
  dashboard: DashboardService;
}

// ADMIN ZONE: everything here is for widget owners.
// Routes that need a login put requireAuth in front of them; the public zone never uses it.
export function adminRouter(deps: AdminDependencies): Router {
  const router = Router();
  router.use(authRouter(deps.auth));
  router.use(widgetsRouter(deps.auth, deps.widgets));
  router.use(dashboardRouter(deps.auth, deps.dashboard));
  return router;
}

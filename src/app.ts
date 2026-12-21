import express, { type Express } from 'express';
import { loadWidgetBundle, type WidgetBundle } from './delivery/widgetBundle';
import { errorHandler } from './middleware/errorHandler';
import { notFound } from './middleware/notFound';
import type { RateLimitSettings } from './middleware/rateLimits';
import type { PublicWidgetRepository } from './repositories/publicWidget.repository';
import { adminRouter } from './routes/admin';
import { healthRouter } from './routes/health.routes';
import { publicRouter } from './routes/public';
import type { AuthService } from './services/auth.service';
import type { DashboardService } from './services/dashboard.service';
import type { SubmissionService } from './services/submission.service';
import type { WidgetService } from './services/widget.service';

export interface AppDependencies {
  checkDatabase: () => Promise<void>;
  auth: AuthService;
  widgets: WidgetService;
  publicWidgets: PublicWidgetRepository;
  submissions: SubmissionService;
  // Owner dashboard: submissions list and stats.
  dashboard: DashboardService;
  // Public submission limits (RATE_LIMIT_* in .env.example). Defaults: 10 per IP and 100 per widget, per minute.
  rateLimits?: RateLimitSettings;
  // The widget script served to websites. Default: widget/widget.js, read once.
  widgetBundle?: WidgetBundle;
  // Express "trust proxy" setting (see TRUST_PROXY in .env.example). Default: don't trust.
  trustProxy?: boolean | number | string;
}

// Builds the Express app without starting a server, so tests can call it directly.
export function createApp(deps: AppDependencies): Express {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', deps.trustProxy ?? false);

  app.use(healthRouter(deps.checkDatabase));

  // Public routes come before the shared JSON parser: they run their CORS checks first
  // and then read the body themselves (10 KB limit).
  app.use(
    publicRouter({
      publicWidgets: deps.publicWidgets,
      submissions: deps.submissions,
      rateLimits: deps.rateLimits ?? { perIpPerMinute: 10, perWidgetPerMinute: 100 },
      widgetBundle: deps.widgetBundle ?? loadWidgetBundle(),
    }),
  );

  // Small limit on purpose: owner requests are small JSON documents, not files.
  app.use(express.json({ limit: '10kb' }));
  app.use(adminRouter({ auth: deps.auth, widgets: deps.widgets, dashboard: deps.dashboard }));

  app.use(notFound);
  app.use(errorHandler);

  return app;
}

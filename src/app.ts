import express, { type Express } from 'express';
import { errorHandler } from './middleware/errorHandler';
import { notFound } from './middleware/notFound';
import { adminRouter } from './routes/admin';
import { healthRouter } from './routes/health.routes';
import { publicRouter } from './routes/public';
import type { AuthService } from './services/auth.service';
import type { WidgetService } from './services/widget.service';

export interface AppDependencies {
  checkDatabase: () => Promise<void>;
  auth: AuthService;
  widgets: WidgetService;
}

// Builds the Express app without starting a server, so tests can call it directly.
export function createApp(deps: AppDependencies): Express {
  const app = express();

  app.disable('x-powered-by');
  // Small limit on purpose: widget submissions are a few fields, not files.
  app.use(express.json({ limit: '10kb' }));

  app.use(healthRouter(deps.checkDatabase));
  app.use(publicRouter());
  app.use(adminRouter({ auth: deps.auth, widgets: deps.widgets }));

  app.use(notFound);
  app.use(errorHandler);

  return app;
}

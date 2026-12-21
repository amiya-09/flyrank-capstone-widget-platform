import { Router } from 'express';
import type { WidgetBundle } from '../../delivery/widgetBundle';
import { createSubmissionRateLimits, type RateLimitSettings } from '../../middleware/rateLimits';
import type { PublicWidgetRepository } from '../../repositories/publicWidget.repository';
import type { SubmissionService } from '../../services/submission.service';
import { submissionsRouter } from './submissions.routes';
import { widgetConfigRouter } from './widgetConfig.routes';
import { widgetScriptRouter } from './widgetScript.routes';

export interface PublicDependencies {
  publicWidgets: PublicWidgetRepository;
  submissions: SubmissionService;
  rateLimits: RateLimitSettings;
  widgetBundle: WidgetBundle;
}

// PUBLIC ZONE: zero trust. Anyone on the internet can call these routes.
// CORS and rate limiting are applied here, never to the admin routes.
// This router reads its own request bodies, after the CORS checks.
//   GET  /widget.js                    tiny loader the embed snippet points at (cached 5 min)
//   GET  /widget/:version/widget.js    the widget itself (cached for a year, new code = new URL)
//   GET  /widgets/:widgetId/config     what to draw (cached 60 s, ETag)
//   POST /submissions/:widgetId        a visitor sends the form
export function publicRouter(deps: PublicDependencies): Router {
  const router = Router();
  router.use(widgetScriptRouter(deps.widgetBundle));
  router.use(widgetConfigRouter(deps.publicWidgets));
  router.use(
    submissionsRouter({
      publicWidgets: deps.publicWidgets,
      submissions: deps.submissions,
      rateLimits: createSubmissionRateLimits(deps.rateLimits),
    }),
  );
  return router;
}

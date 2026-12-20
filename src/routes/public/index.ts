import { Router } from 'express';
import type { PublicWidgetRepository } from '../../repositories/publicWidget.repository';
import type { SubmissionService } from '../../services/submission.service';
import { submissionsRouter } from './submissions.routes';

export interface PublicDependencies {
  publicWidgets: PublicWidgetRepository;
  submissions: SubmissionService;
}

// PUBLIC ZONE: zero trust. Anyone on the internet can call these routes.
// CORS (and, next, rate limiting) are applied here, never to the admin routes.
// This router reads its own request bodies, after the CORS checks.
// Coming next: GET /widgets/:id/config, GET /widget.js.
export function publicRouter(deps: PublicDependencies): Router {
  const router = Router();
  router.use(submissionsRouter(deps.publicWidgets, deps.submissions));
  return router;
}

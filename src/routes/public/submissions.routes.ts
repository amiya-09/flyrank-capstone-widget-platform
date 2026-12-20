import express, { type RequestHandler, Router } from 'express';
import { clientIp } from '../../lib/clientIp';
import { HttpError } from '../../lib/httpError';
import { honeypot } from '../../middleware/honeypot';
import {
  getPublicWidget,
  loadPublicWidget,
  rejectDisallowedOrigin,
  widgetCors,
} from '../../middleware/publicWidget';
import type { PublicWidgetRepository } from '../../repositories/publicWidget.repository';
import type { SubmissionService } from '../../services/submission.service';
import { buildSubmissionSchema, idempotencyKeySchema } from '../../validation/submission.schemas';
import type { WidgetField } from '../../validation/widget.schemas';

// POST /submissions/:widgetId: a visitor on someone's website sends the widget's form.
// Open to the whole internet, so every step assumes the input is hostile.
export interface SubmissionsRouterDeps {
  publicWidgets: PublicWidgetRepository;
  submissions: SubmissionService;
  rateLimits: { perIp: RequestHandler; perWidget: RequestHandler };
}

export function submissionsRouter({ publicWidgets: widgets, submissions, rateLimits }: SubmissionsRouterDeps): Router {
  const router = Router();

  router
    .route('/submissions/:widgetId')
    // 1. Too many sends from this IP? (429, before any database work.)
    // 2. Which widget? 3. Is this website allowed? 4. CORS headers (and the preflight answer).
    // These run before the body is read, so even error answers carry CORS headers
    // and the widget on the page can read them.
    .all(rateLimits.perIp, loadPublicWidget(widgets), rejectDisallowedOrigin, widgetCors)
    .post(
      // 5. Too many sends to this widget from everyone together? (429)
      rateLimits.perWidget,
      // 6. Only JSON. A form post or plain text gets 415, not a confusing 400.
      (req, _res, next) => {
        next(req.is('application/json') ? undefined : new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send the body as application/json'));
      },
      // 7. Read at most 10 KB (413 above that, 400 for broken JSON).
      express.json({ limit: '10kb' }),
      // 8. Hidden honeypot field filled in? Pretend success, store nothing.
      honeypot,
      async (req, res) => {
        const widget = getPublicWidget(res);

        // 9. Check the data against this widget's own fields.
        const parsed = buildSubmissionSchema(widget.fields as WidgetField[]).safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(
            400,
            'VALIDATION_ERROR',
            'Submission is invalid',
            parsed.error.issues.map((issue) => ({
              field:
                issue.code === 'unrecognized_keys'
                  ? [...issue.path, issue.keys.join(', ')].join('.')
                  : issue.path.join('.'),
              message: issue.message,
            })),
          );
        }

        const rawKey = req.get('idempotency-key');
        let idempotencyKey: string | null = null;
        if (rawKey !== undefined) {
          const key = idempotencyKeySchema.safeParse(rawKey);
          if (!key.success) {
            throw new HttpError(400, 'INVALID_IDEMPOTENCY_KEY', key.error.issues[0]?.message ?? 'Invalid Idempotency-Key');
          }
          idempotencyKey = key.data;
        }

        // 10. Store it (once, even if sent twice with the same key).
        const outcome = await submissions.submit({
          widgetId: widget.id,
          data: parsed.data.data as Record<string, string>,
          ipAddress: clientIp(req),
          idempotencyKey,
        });

        if (outcome.replayed) res.set('Idempotent-Replayed', 'true');
        res.status(201).json({ submission: outcome.submission });
      },
    );

  return router;
}

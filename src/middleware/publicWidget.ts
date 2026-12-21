import cors from 'cors';
import type { RequestHandler, Response } from 'express';
import { HttpError } from '../lib/httpError';
import type { PublicWidget, PublicWidgetRepository } from '../repositories/publicWidget.repository';

export function getPublicWidget(res: Response): PublicWidget {
  const widget = res.locals.widget as PublicWidget | undefined;
  if (!widget) throw new Error('getPublicWidget called before loadPublicWidget');
  return widget;
}

// Looks up the widget named in the URL (:widgetId). Unknown or switched-off widgets get 404.
// Runs for the preflight too: the browser's OPTIONS request has no body, which is
// why the widget id lives in the URL.
export function loadPublicWidget(widgets: PublicWidgetRepository): RequestHandler {
  return async (req, res, next) => {
    const widget = await widgets.findActiveById(String(req.params.widgetId));
    if (!widget) {
      next(new HttpError(404, 'WIDGET_NOT_FOUND', 'Widget not found'));
      return;
    }
    res.locals.widget = widget;
    next();
  };
}

function originAllowed(widget: PublicWidget, origin: string | undefined): boolean {
  // No Origin header: not a browser on another site (curl, a server). CORS doesn't apply;
  // rate limits and spam checks are what protect us from those.
  if (!origin) return true;
  // Empty list: the owner hasn't restricted it, any website may embed the widget.
  if (widget.allowedOrigins.length === 0) return true;
  return widget.allowedOrigins.includes(origin);
}

// Refuses requests from websites the owner didn't allow, for the preflight and the real POST.
export const rejectDisallowedOrigin: RequestHandler = (req, res, next) => {
  const widget = getPublicWidget(res);
  res.vary('Origin');
  if (!originAllowed(widget, req.get('origin'))) {
    next(new HttpError(403, 'ORIGIN_NOT_ALLOWED', 'This website is not allowed to use this widget'));
    return;
  }
  next();
};

// For allowed origins: the standard cors middleware writes the CORS headers and answers
// the preflight (204). It echoes the caller's origin instead of "*", with Vary: Origin.
export const widgetCors: RequestHandler = cors({
  origin: true,
  methods: ['POST'],
  allowedHeaders: ['Content-Type', 'Idempotency-Key'],
  maxAge: 600,
  optionsSuccessStatus: 204,
});

// CORS for reading a widget's public config. A plain GET with no custom headers, so the
// browser sends no preflight; the header just lets the widget's script read the answer.
export const configCors: RequestHandler = cors({
  origin: true,
  methods: ['GET'],
  maxAge: 600,
  optionsSuccessStatus: 204,
});

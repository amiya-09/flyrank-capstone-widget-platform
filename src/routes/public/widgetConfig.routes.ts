import { Router } from 'express';
import { configCors, getPublicWidget, loadPublicWidget, rejectDisallowedOrigin } from '../../middleware/publicWidget';
import type { PublicWidget, PublicWidgetRepository } from '../../repositories/publicWidget.repository';
import {
  DEFAULT_DISPLAY_OPTIONS,
  type DisplayOptions,
  type WidgetField,
} from '../../validation/widget.schemas';

// Browsers and CDNs may reuse the config for 60 seconds, then keep showing the old copy for up
// to 5 more minutes while they fetch a fresh one in the background. An owner's edit therefore
// reaches visitors within about a minute, and a busy page costs us one lookup a minute, not one per visit.
export const CONFIG_CACHE_CONTROL = 'public, max-age=60, stale-while-revalidate=300';

export interface PublicWidgetConfig {
  widget: {
    id: string;
    type: PublicWidget['type'];
    title: string;
    description: string | null;
    buttonText: string;
    fields: WidgetField[];
    displayOptions: DisplayOptions;
  };
  // Relative on purpose: the widget joins it to the address it was loaded from.
  submitPath: string;
}

// Builds the answer field by field (an allow-list), so nothing new on the widget row
// can leak to the public by accident.
export function toPublicConfig(widget: PublicWidget): PublicWidgetConfig {
  const fields = widget.fields as WidgetField[];
  const display = (widget.displayOptions ?? {}) as Partial<DisplayOptions>;
  return {
    widget: {
      id: widget.id,
      type: widget.type,
      title: widget.title,
      description: widget.description,
      buttonText: widget.buttonText,
      fields: fields.map(({ name, label, kind, required, maxLength }) => ({ name, label, kind, required, maxLength })),
      displayOptions: {
        position: display.position ?? DEFAULT_DISPLAY_OPTIONS.position,
        primaryColor: display.primaryColor ?? DEFAULT_DISPLAY_OPTIONS.primaryColor,
        successMessage: display.successMessage ?? DEFAULT_DISPLAY_OPTIONS.successMessage,
      },
    },
    submitPath: `/submissions/${widget.id}`,
  };
}

// GET /widgets/:widgetId/config: what the widget script needs to draw the form.
// Public and cached. Unknown or switched-off widgets get 404; websites the owner
// didn't allow get 403, so the widget doesn't render there at all.
export function widgetConfigRouter(widgets: PublicWidgetRepository): Router {
  const router = Router();

  router
    .route('/widgets/:widgetId/config')
    .all(loadPublicWidget(widgets), rejectDisallowedOrigin, configCors)
    .get((_req, res) => {
      res.set('Cache-Control', CONFIG_CACHE_CONTROL);
      // res.json adds an ETag (a fingerprint of the body). When the browser sends it back in
      // If-None-Match and nothing changed, Express answers 304 with no body.
      res.json(toPublicConfig(getPublicWidget(res)));
    });

  return router;
}

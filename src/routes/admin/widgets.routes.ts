import { Router, type Request } from 'express';
import { getOwnerId, requireAuth } from '../../middleware/requireAuth';
import { validateBody } from '../../middleware/validateBody';
import type { AuthService } from '../../services/auth.service';
import type { WidgetService } from '../../services/widget.service';
import { createWidgetSchema, updateWidgetSchema } from '../../validation/widget.schemas';

function widgetId(req: Request): string {
  return String(req.params.id);
}

// Widget management for logged-in owners. Every route here sits behind requireAuth,
// and every call passes the owner id from the token down to the service.
export function widgetsRouter(auth: AuthService, widgets: WidgetService): Router {
  const router = Router();
  router.use('/widgets', requireAuth(auth));

  router.post('/widgets', validateBody(createWidgetSchema), async (req, res) => {
    const widget = await widgets.create(getOwnerId(req), req.body);
    res.status(201).json({ widget });
  });

  router.get('/widgets', async (req, res) => {
    const list = await widgets.list(getOwnerId(req));
    res.status(200).json({ widgets: list });
  });

  router.get('/widgets/:id', async (req, res) => {
    const widget = await widgets.get(getOwnerId(req), widgetId(req));
    res.status(200).json({ widget });
  });

  router.patch('/widgets/:id', validateBody(updateWidgetSchema), async (req, res) => {
    const widget = await widgets.update(getOwnerId(req), widgetId(req), req.body);
    res.status(200).json({ widget });
  });

  router.delete('/widgets/:id', async (req, res) => {
    await widgets.remove(getOwnerId(req), widgetId(req));
    res.status(204).end();
  });

  router.get('/widgets/:id/embed', async (req, res) => {
    const embed = await widgets.embed(getOwnerId(req), widgetId(req));
    res.status(200).json(embed);
  });

  return router;
}

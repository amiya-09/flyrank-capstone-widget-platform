import { Router, type Response } from 'express';
import { bundlePath, buildLoader, VERSION_PATTERN, type WidgetBundle } from '../../delivery/widgetBundle';
import { HttpError } from '../../lib/httpError';

// The loader is what the snippet points at, so it must stay short-lived: after a release,
// every website picks up the new bundle within 5 minutes.
export const LOADER_CACHE_CONTROL = 'public, max-age=300';
// A versioned bundle never changes (new code = new URL), so it can be cached for a year.
export const BUNDLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';

function sendScript(res: Response, code: string, cacheControl: string): void {
  res.set({
    'Content-Type': 'application/javascript; charset=utf-8',
    'Cache-Control': cacheControl,
    // Browsers must not guess another type; pages with strict isolation (COEP) may still load it.
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'cross-origin',
  });
  // res.send adds an ETag and answers 304 when the browser already has this exact file.
  res.send(code);
}

// GET /widget.js and GET /widget/:version/widget.js. Plain script tags need no CORS.
export function widgetScriptRouter(bundle: WidgetBundle): Router {
  const router = Router();
  const loader = buildLoader(bundle);
  const currentPath = bundlePath(bundle);

  router.get('/widget.js', (_req, res) => {
    sendScript(res, loader, LOADER_CACHE_CONTROL);
  });

  router.get('/widget/:version/widget.js', (req, res) => {
    const version = String(req.params.version);
    if (version === bundle.version) {
      sendScript(res, bundle.code, BUNDLE_CACHE_CONTROL);
      return;
    }
    if (!VERSION_PATTERN.test(version)) {
      throw new HttpError(404, 'NOT_FOUND', 'Route not found');
    }
    // An old version: a page still holding a loader from before the last release.
    // Send it to the current bundle instead of breaking the widget. Not cached, since
    // "current" changes with the next release.
    res.set('Cache-Control', 'no-cache');
    res.redirect(302, currentPath);
  });

  return router;
}

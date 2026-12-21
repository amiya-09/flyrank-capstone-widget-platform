import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// The widget script that runs on customers' websites, plus its version.
export interface WidgetBundle {
  // First 12 hex characters of the SHA-256 of the code. Any change to the code changes it.
  version: string;
  code: string;
}

// widget/widget.js sits at the repo root, two folders up from both src/delivery and dist/delivery.
export const WIDGET_SOURCE_PATH = path.resolve(__dirname, '..', '..', 'widget', 'widget.js');

export const VERSION_PATTERN = /^[a-f0-9]{12}$/;

export function createWidgetBundle(code: string): WidgetBundle {
  const version = createHash('sha256').update(code).digest('hex').slice(0, 12);
  return { version, code };
}

let cached: WidgetBundle | undefined;

// Read once, at startup. A new release means a new process, so the file never changes underneath us.
export function loadWidgetBundle(): WidgetBundle {
  cached ??= createWidgetBundle(readFileSync(WIDGET_SOURCE_PATH, 'utf8'));
  return cached;
}

export function bundlePath(bundle: WidgetBundle): string {
  return `/widget/${bundle.version}/widget.js`;
}

// The tiny script behind the embed snippet (/widget.js?id=...). It only knows where the current
// versioned bundle lives. For each snippet on the page it:
//   1. adds an empty box right after the snippet's script tag (where the widget will be drawn),
//   2. queues { widget id, box, API address } for the bundle,
//   3. adds the bundle's script tag once per page, however many widgets there are.
// The API address is taken from the snippet's own src, so the same code works on any host.
export function buildLoader(bundle: WidgetBundle): string {
  return `(function () {
  'use strict';
  var script = document.currentScript;
  if (!script || !script.src) return;
  var src = new URL(script.src);
  var widgetId = src.searchParams.get('id');
  if (!widgetId) {
    console.warn('[FlyRank widget] the embed snippet is missing ?id=');
    return;
  }
  var host = document.createElement('div');
  host.setAttribute('data-flyrank-widget', widgetId);
  script.parentNode.insertBefore(host, script.nextSibling);
  (window.FlyRankWidgetQueue = window.FlyRankWidgetQueue || []).push({ widgetId: widgetId, host: host, apiBase: src.origin });
  if (document.querySelector('script[data-flyrank-bundle]')) return;
  var bundle = document.createElement('script');
  bundle.src = src.origin + ${JSON.stringify(bundlePath(bundle))};
  bundle.async = true;
  bundle.setAttribute('data-flyrank-bundle', ${JSON.stringify(bundle.version)});
  (document.head || document.documentElement).appendChild(bundle);
})();
`;
}

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import request from 'supertest';
import { createApp } from '../../src/app';
import {
  bundlePath,
  buildLoader,
  createWidgetBundle,
  loadWidgetBundle,
  WIDGET_SOURCE_PATH,
  type WidgetBundle,
} from '../../src/delivery/widgetBundle';
import { unusedAuth, unusedDashboard, unusedPublicWidgets, unusedSubmissions, unusedWidgets } from '../helpers/fakes';

const releaseA = createWidgetBundle('console.log("widget release A");');
const releaseB = createWidgetBundle('console.log("widget release B");');

function appWith(bundle: WidgetBundle) {
  return createApp({
    checkDatabase: async () => {},
    auth: unusedAuth,
    widgets: unusedWidgets,
    publicWidgets: unusedPublicWidgets,
    submissions: unusedSubmissions,
    dashboard: unusedDashboard,
    widgetBundle: bundle,
  });
}

describe('widget versions', () => {
  it('the version is the first 12 hex characters of the code fingerprint', () => {
    const expected = createHash('sha256').update('console.log("widget release A");').digest('hex').slice(0, 12);

    expect(releaseA.version).toBe(expected);
    expect(releaseA.version).toMatch(/^[a-f0-9]{12}$/);
  });

  it('the same code always gets the same version, changed code gets a new one', () => {
    expect(createWidgetBundle(releaseA.code).version).toBe(releaseA.version);
    expect(releaseB.version).not.toBe(releaseA.version);
    expect(bundlePath(releaseB)).not.toBe(bundlePath(releaseA));
  });

  it('the real widget is read from widget/widget.js and is valid JavaScript', () => {
    const real = loadWidgetBundle();

    expect(real.code).toBe(readFileSync(WIDGET_SOURCE_PATH, 'utf8'));
    expect(real.version).toBe(createWidgetBundle(real.code).version);
    expect(() => new vm.Script(real.code)).not.toThrow();
  });
});

describe('GET /widget.js (the loader the snippet points at)', () => {
  it('is JavaScript, cached for 5 minutes, and points to the current versioned widget', async () => {
    const res = await request(appWith(releaseA)).get('/widget.js?id=abc');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/javascript; charset=utf-8');
    expect(res.headers['cache-control']).toBe('public, max-age=300');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.text).toContain(`"/widget/${releaseA.version}/widget.js"`);
  });

  it('a new release changes the loader, so websites move to the new widget without a new snippet', async () => {
    const before = await request(appWith(releaseA)).get('/widget.js?id=abc');
    const after = await request(appWith(releaseB)).get('/widget.js?id=abc');

    expect(after.text).toContain(`"/widget/${releaseB.version}/widget.js"`);
    expect(after.text).not.toContain(releaseA.version);
    expect(after.headers.etag).not.toBe(before.headers.etag);
  });

  it('answers 304 when the browser already has this loader', async () => {
    const app = appWith(releaseA);
    const first = await request(app).get('/widget.js?id=abc');

    const again = await request(app).get('/widget.js?id=abc').set('If-None-Match', first.headers.etag as string);

    expect(again.status).toBe(304);
    expect(again.text).toBe('');
  });
});

describe('GET /widget/:version/widget.js (the widget itself)', () => {
  it('serves the current version, cached for a year as immutable', async () => {
    const res = await request(appWith(releaseA)).get(bundlePath(releaseA));

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/javascript; charset=utf-8');
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(res.text).toBe(releaseA.code);
  });

  it('sends an old version to the current one (not cached), so a stale loader still works', async () => {
    const res = await request(appWith(releaseB)).get(bundlePath(releaseA));

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(bundlePath(releaseB));
    expect(res.headers['cache-control']).toBe('no-cache');
  });

  it.each(['latest', '../../etc', 'ABCDEF123456', '0123456789abcdef'])('returns a JSON 404 for the made-up version %s', async (version) => {
    const res = await request(appWith(releaseA)).get(`/widget/${encodeURIComponent(version)}/widget.js`);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});

// Runs the real loader code against a tiny stand-in for a web page (no browser needed).
// The full browser test, on a second website, is in the customer test page piece.
describe('what the loader does on a page', () => {
  interface FakeElement {
    tag: string;
    attributes: Record<string, string>;
    src?: string;
    async?: boolean;
    setAttribute(name: string, value: string): void;
  }

  function fakePage() {
    const inserted: FakeElement[] = [];
    const headScripts: FakeElement[] = [];
    const warnings: string[] = [];
    const makeElement = (tag: string): FakeElement => ({
      tag,
      attributes: {},
      setAttribute(name, value) {
        this.attributes[name] = value;
      },
    });
    const snippet = (src: string) => ({
      src,
      nextSibling: null,
      parentNode: { insertBefore: (node: FakeElement) => inserted.push(node) },
    });
    const document = {
      currentScript: null as ReturnType<typeof snippet> | null,
      createElement: makeElement,
      querySelector: (selector: string) =>
        selector === 'script[data-flyrank-bundle]' ? (headScripts.find((s) => 'data-flyrank-bundle' in s.attributes) ?? null) : null,
      head: { appendChild: (node: FakeElement) => headScripts.push(node) },
    };
    const window: { FlyRankWidgetQueue?: Array<{ widgetId: string; host: FakeElement; apiBase: string }> } = {};
    const context = vm.createContext({ document, window, URL, console: { warn: (m: string) => warnings.push(m) } });
    const loader = new vm.Script(buildLoader(releaseA));
    const runSnippet = (src: string) => {
      document.currentScript = snippet(src);
      loader.runInContext(context);
    };
    return { runSnippet, inserted, headScripts, warnings, window };
  }

  it('adds a box after each snippet, queues each widget, and loads the widget script once', () => {
    const page = fakePage();

    page.runSnippet('https://api.example.test/widget.js?id=widget-1');
    page.runSnippet('https://api.example.test/widget.js?id=widget-2');

    expect(page.inserted.map((el) => el.attributes['data-flyrank-widget'])).toEqual(['widget-1', 'widget-2']);
    expect(page.window.FlyRankWidgetQueue?.map((q) => [q.widgetId, q.apiBase])).toEqual([
      ['widget-1', 'https://api.example.test'],
      ['widget-2', 'https://api.example.test'],
    ]);
    expect(page.window.FlyRankWidgetQueue?.[0]?.host).toBe(page.inserted[0]);
    expect(page.headScripts).toHaveLength(1);
    expect(page.headScripts[0]?.src).toBe(`https://api.example.test/widget/${releaseA.version}/widget.js`);
    expect(page.headScripts[0]?.async).toBe(true);
  });

  it('does nothing but warn when the snippet has no ?id=', () => {
    const page = fakePage();

    page.runSnippet('https://api.example.test/widget.js');

    expect(page.inserted).toHaveLength(0);
    expect(page.headScripts).toHaveLength(0);
    expect(page.warnings).toEqual(['[FlyRank widget] the embed snippet is missing ?id=']);
  });
});

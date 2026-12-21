import { createGeoChain } from '../../src/geo/geoChain';
import { isLocatableIp } from '../../src/geo/privateIp';
import type { GeoProvider } from '../../src/geo/types';
import { answerA, answerB, FakeGeoProvider } from '../helpers/fakeGeo';

const PUBLIC_IP = '81.2.69.142';

function setup(options: { timeoutMs?: number; cooldownMs?: number } = {}) {
  const a = new FakeGeoProvider('provider-a', answerA);
  const b = new FakeGeoProvider('provider-b', answerB);
  const logs: string[] = [];
  let clock = 1_000_000;
  const geo = createGeoChain({
    providers: [a, b],
    timeoutMs: options.timeoutMs ?? 50,
    cooldownMs: options.cooldownMs ?? 0,
    now: () => clock,
    log: (line) => logs.push(line),
  });
  return { a, b, geo, logs, advance: (ms: number) => (clock += ms) };
}

describe('geo fallback chain', () => {
  it('uses provider A when it answers, and never asks B', async () => {
    const { a, b, geo, logs } = setup();

    expect(await geo.locate(PUBLIC_IP)).toEqual({ ...answerA, source: 'provider-a' });
    expect(a.calls).toEqual([PUBLIC_IP]);
    expect(b.calls).toEqual([]);
    expect(logs).toEqual([]);
  });

  it('A down -> B answers -> enriched by B, with a log line', async () => {
    const { a, b, geo, logs } = setup();
    a.mode = 'down';

    expect(await geo.locate(PUBLIC_IP)).toEqual({ ...answerB, source: 'provider-b' });
    expect(b.calls).toEqual([PUBLIC_IP]);
    expect(logs).toEqual(['geo: provider-a failed (connect ECONNREFUSED), trying provider-b']);
  });

  it('A too slow -> gives up after the timeout and B answers', async () => {
    const { a, geo, logs } = setup({ timeoutMs: 30 });
    a.mode = 'hang';

    const started = Date.now();
    const result = await geo.locate(PUBLIC_IP);

    expect(result.source).toBe('provider-b');
    expect(Date.now() - started).toBeLessThan(1000);
    expect(logs).toEqual(['geo: provider-a failed (timeout), trying provider-b']);
  });

  it('a provider that ignores the abort signal still times out', async () => {
    const stubborn: GeoProvider = { name: 'stubborn', lookup: () => new Promise(() => {}) };
    const logs: string[] = [];
    const geo = createGeoChain({ providers: [stubborn], timeoutMs: 30, cooldownMs: 0, log: (l) => logs.push(l) });

    expect(await geo.locate(PUBLIC_IP)).toEqual({ country: null, city: null, source: null });
    expect(logs).toEqual(['geo: stubborn failed (timeout), saving without a location']);
  });

  it('all providers down -> resolves with nulls, never throws', async () => {
    const { a, b, geo, logs } = setup();
    a.mode = 'down';
    b.mode = 'down';

    await expect(geo.locate(PUBLIC_IP)).resolves.toEqual({ country: null, city: null, source: null });
    expect(logs).toEqual([
      'geo: provider-a failed (connect ECONNREFUSED), trying provider-b',
      'geo: provider-b failed (connect ECONNREFUSED), saving without a location',
    ]);
  });

  it('a provider that throws synchronously is treated as down', async () => {
    const broken: GeoProvider = {
      name: 'broken',
      lookup: () => {
        throw new Error('bug in adapter');
      },
    };
    const b = new FakeGeoProvider('provider-b', answerB);
    const geo = createGeoChain({ providers: [broken, b], timeoutMs: 50, cooldownMs: 0, log: () => {} });

    expect((await geo.locate(PUBLIC_IP)).source).toBe('provider-b');
  });

  it('after A fails, skips it during the cool-down and asks it again afterwards', async () => {
    const { a, b, geo, logs, advance } = setup({ cooldownMs: 30_000 });
    a.mode = 'down';
    await geo.locate(PUBLIC_IP);
    a.mode = 'answer';

    advance(10_000);
    expect((await geo.locate(PUBLIC_IP)).source).toBe('provider-b');
    expect(a.calls).toHaveLength(1); // not asked during the cool-down
    expect(logs[1]).toBe('geo: skipping provider-a (failed recently), trying provider-b');

    advance(25_000);
    expect((await geo.locate(PUBLIC_IP)).source).toBe('provider-a');
    expect(a.calls).toHaveLength(2);
    expect(b.calls).toHaveLength(2);
  });

  it.each(['127.0.0.1', '10.1.2.3', '172.16.5.4', '192.168.1.10', '100.64.0.1', '169.254.1.1', '::1', 'fd00::1', 'fe80::1', 'not-an-ip', ''])(
    'does not ask any provider about %p',
    async (ip) => {
      const { a, b, geo } = setup();

      expect(await geo.locate(ip)).toEqual({ country: null, city: null, source: null });
      expect(a.calls).toEqual([]);
      expect(b.calls).toEqual([]);
    },
  );

  it.each(['81.2.69.142', '203.0.113.9', '2001:db8::1', '172.32.0.1'])('treats %p as locatable', (ip) => {
    expect(isLocatableIp(ip)).toBe(true);
  });

  it('includes the underlying cause when fetch only says "fetch failed"', async () => {
    const dns: GeoProvider = {
      name: 'dns-broken',
      lookup: () => Promise.reject(new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code: 'ENOTFOUND' }) })),
    };
    const logs: string[] = [];
    const geo = createGeoChain({ providers: [dns], timeoutMs: 50, cooldownMs: 0, log: (l) => logs.push(l) });
    await geo.locate(PUBLIC_IP);

    expect(logs).toEqual(['geo: dns-broken failed (fetch failed: ENOTFOUND), saving without a location']);
  });

  it('never puts the visitor IP in the log', async () => {
    const { a, b, geo, logs } = setup();
    a.mode = 'down';
    b.mode = 'down';
    await geo.locate(PUBLIC_IP);

    expect(logs.join('\n')).not.toContain(PUBLIC_IP);
  });
});

describe('GEO_DEMO_PUBLIC_IP (local demos)', () => {
  function demoSetup(demoPublicIp?: string) {
    const a = new FakeGeoProvider('provider-a', answerA);
    const geo = createGeoChain({ providers: [a], timeoutMs: 50, cooldownMs: 0, demoPublicIp, log: () => {} });
    return { a, geo };
  }

  it('looks up the demo IP when the visitor is on a local address (Docker, localhost)', async () => {
    const { a, geo } = demoSetup(PUBLIC_IP);

    expect(await geo.locate('172.18.0.1')).toEqual({ ...answerA, source: 'provider-a' });
    expect(await geo.locate('::1')).toEqual({ ...answerA, source: 'provider-a' });
    expect(a.calls).toEqual([PUBLIC_IP, PUBLIC_IP]);
  });

  it('never replaces a real public visitor IP', async () => {
    const { a, geo } = demoSetup(PUBLIC_IP);

    await geo.locate('203.0.113.50');
    expect(a.calls).toEqual(['203.0.113.50']);
  });

  it('is off when not set: local visitors get no location and cost no lookup', async () => {
    const { a, geo } = demoSetup(undefined);

    expect(await geo.locate('172.18.0.1')).toEqual({ country: null, city: null, source: null });
    expect(a.calls).toEqual([]);
  });
});

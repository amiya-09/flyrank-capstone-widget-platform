import type { FetchFn, GeoProvider, GeoResult } from './types';

// Turns empty strings into null so "unknown" always looks the same.
function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

async function getJson(fetchFn: FetchFn, url: string, signal: AbortSignal): Promise<unknown> {
  const res = await fetchFn(url, {
    signal,
    headers: { Accept: 'application/json', 'User-Agent': 'widget-platform/1.0' },
  });
  if (res.status === 429) throw new Error('over its rate limit (429)');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// Provider A: ip-api.com. Free tier: 45 lookups a minute, plain HTTP only (HTTPS is paid).
// Answers {"status":"success","country":"India","city":"Jaipur"} or {"status":"fail","message":"..."}.
export function createIpApiComProvider(fetchFn: FetchFn = fetch): GeoProvider {
  return {
    name: 'ip-api.com',
    async lookup(ip, signal): Promise<GeoResult> {
      const body = (await getJson(
        fetchFn,
        `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,message,country,city`,
        signal,
      )) as { status?: unknown; message?: unknown; country?: unknown; city?: unknown };
      if (body.status !== 'success') {
        throw new Error(`answered "${text(body.message) ?? 'fail'}"`);
      }
      return { country: text(body.country), city: text(body.city) };
    },
  };
}

// Provider B: ipapi.co. Free tier with a daily cap, HTTPS.
// Answers {"country_name":"India","city":"Jaipur",...} or {"error":true,"reason":"..."}.
export function createIpapiCoProvider(fetchFn: FetchFn = fetch): GeoProvider {
  return {
    name: 'ipapi.co',
    async lookup(ip, signal): Promise<GeoResult> {
      const body = (await getJson(fetchFn, `https://ipapi.co/${encodeURIComponent(ip)}/json/`, signal)) as {
        error?: unknown;
        reason?: unknown;
        country_name?: unknown;
        city?: unknown;
      };
      if (body.error) {
        throw new Error(`answered "${text(body.reason) ?? 'error'}"`);
      }
      return { country: text(body.country_name), city: text(body.city) };
    },
  };
}

export const GEO_PROVIDER_NAMES = ['ip-api.com', 'ipapi.co'] as const;
export type GeoProviderName = (typeof GEO_PROVIDER_NAMES)[number];

// For demos and the evaluator's probe: replaces each provider named in GEO_PROVIDERS_DOWN with
// one that always fails, exactly as if that service were down. Everything else (the chain,
// the fallback, the cool-down, the log lines) runs as normal.
export function switchOffProviders(providers: GeoProvider[], down: readonly string[]): GeoProvider[] {
  return providers.map((provider) =>
    down.includes(provider.name)
      ? {
          name: provider.name,
          lookup: () => Promise.reject(new Error('switched off by GEO_PROVIDERS_DOWN')),
        }
      : provider,
  );
}

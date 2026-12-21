import { isLocatableIp } from './privateIp';
import type { GeoLocation, GeoLookup, GeoProvider, GeoResult } from './types';

export interface GeoChainOptions {
  // Tried in this order. The first one that answers wins.
  providers: GeoProvider[];
  // How long each provider gets before we give up on it and try the next.
  timeoutMs: number;
  // After a provider fails, skip it for this long so visitors don't each wait out its timeout.
  cooldownMs: number;
  // Local demos only: a public IP to look up instead when the visitor's IP is a local one
  // (127.0.0.1, or Docker's 172.x). The visitor's real IP is still what is stored and rate-limited.
  demoPublicIp?: string;
  // Injectable for tests.
  now?: () => number;
  log?: (line: string) => void;
}

const NOTHING: GeoLocation = { country: null, city: null, source: null };

class TimeoutError extends Error {
  constructor() {
    super('timeout');
  }
}

// Gives the provider timeoutMs to answer. On time-out the signal is aborted (so a real fetch
// stops) and we move on even if the provider ignores the signal.
async function withTimeout(provider: GeoProvider, ip: string, timeoutMs: number): Promise<GeoResult> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new TimeoutError());
    }, timeoutMs);
  });
  try {
    return await Promise.race([provider.lookup(ip, controller.signal), timedOut]);
  } catch (err) {
    // Aborting makes a real fetch fail with its own "aborted" error, sometimes before our
    // timer's rejection wins the race. Either way the true reason is the time-out.
    if (controller.signal.aborted) throw new TimeoutError();
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function reasonOf(err: unknown): string {
  if (err instanceof TimeoutError) return 'timeout';
  let message = err instanceof Error ? err.message : String(err);
  // Node's fetch says only "fetch failed"; the useful part (DNS, refused, reset) is in cause.
  const cause = err instanceof Error ? (err.cause as { code?: unknown; message?: unknown } | undefined) : undefined;
  const detail = typeof cause?.code === 'string' ? cause.code : typeof cause?.message === 'string' ? cause.message : null;
  if (detail) message = `${message}: ${detail}`;
  // One short line; never a stack trace.
  return message.split('\n')[0]?.slice(0, 120) || 'unknown error';
}

// The fallback chain: provider A, then B, then save without a location.
// Degrade, never fail: locate() always resolves.
export function createGeoChain(options: GeoChainOptions): GeoLookup {
  const { providers, timeoutMs, cooldownMs } = options;
  const now = options.now ?? Date.now;
  const log = options.log ?? ((line: string) => console.warn(line));
  // provider name -> time until which we skip it
  const coolingUntil = new Map<string, number>();

  return {
    async locate(visitorIp) {
      const ip = !isLocatableIp(visitorIp) && options.demoPublicIp ? options.demoPublicIp : visitorIp;
      if (!isLocatableIp(ip)) return NOTHING;

      for (const [index, provider] of providers.entries()) {
        const next = providers[index + 1]?.name;
        const then = next ? `trying ${next}` : 'saving without a location';

        const until = coolingUntil.get(provider.name);
        if (until !== undefined && until > now()) {
          log(`geo: skipping ${provider.name} (failed recently), ${then}`);
          continue;
        }

        try {
          const found = await withTimeout(provider, ip, timeoutMs);
          coolingUntil.delete(provider.name);
          return { country: found.country, city: found.city, source: provider.name };
        } catch (err) {
          coolingUntil.set(provider.name, now() + cooldownMs);
          log(`geo: ${provider.name} failed (${reasonOf(err)}), ${then}`);
        }
      }
      return NOTHING;
    },
  };
}

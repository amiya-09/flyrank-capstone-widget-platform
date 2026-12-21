import { createIpApiComProvider, createIpapiCoProvider, switchOffProviders } from '../../src/geo/providers';
import type { FetchFn } from '../../src/geo/types';

// A fetch stand-in: no network. Records the URL and returns the given status and body.
function fakeFetch(status: number, body: unknown) {
  const urls: string[] = [];
  const fn = (async (url: string | URL | Request) => {
    urls.push(String(url));
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }) as FetchFn;
  return { fn, urls };
}

const signal = new AbortController().signal;

describe('ip-api.com adapter (provider A)', () => {
  it('reads country and city from a success answer', async () => {
    const { fn, urls } = fakeFetch(200, { status: 'success', country: 'India', city: 'Jaipur' });

    await expect(createIpApiComProvider(fn).lookup('81.2.69.142', signal)).resolves.toEqual({ country: 'India', city: 'Jaipur' });
    expect(urls).toEqual(['http://ip-api.com/json/81.2.69.142?fields=status,message,country,city']);
  });

  it('throws on a "fail" answer, so the chain moves on', async () => {
    const { fn } = fakeFetch(200, { status: 'fail', message: 'reserved range' });

    await expect(createIpApiComProvider(fn).lookup('81.2.69.142', signal)).rejects.toThrow('answered "reserved range"');
  });

  it('throws when over its rate limit', async () => {
    const { fn } = fakeFetch(429, {});

    await expect(createIpApiComProvider(fn).lookup('81.2.69.142', signal)).rejects.toThrow('429');
  });

  it('turns empty values into null', async () => {
    const { fn } = fakeFetch(200, { status: 'success', country: 'India', city: '' });

    await expect(createIpApiComProvider(fn).lookup('81.2.69.142', signal)).resolves.toEqual({ country: 'India', city: null });
  });
});

describe('ipapi.co adapter (provider B)', () => {
  it('reads country_name and city', async () => {
    const { fn, urls } = fakeFetch(200, { ip: '81.2.69.142', country_name: 'United Kingdom', city: 'London' });

    await expect(createIpapiCoProvider(fn).lookup('81.2.69.142', signal)).resolves.toEqual({ country: 'United Kingdom', city: 'London' });
    expect(urls).toEqual(['https://ipapi.co/81.2.69.142/json/']);
  });

  it('throws on an error answer', async () => {
    const { fn } = fakeFetch(200, { error: true, reason: 'RateLimited' });

    await expect(createIpapiCoProvider(fn).lookup('81.2.69.142', signal)).rejects.toThrow('answered "RateLimited"');
  });

  it('throws on a server error', async () => {
    const { fn } = fakeFetch(503, {});

    await expect(createIpapiCoProvider(fn).lookup('81.2.69.142', signal)).rejects.toThrow('HTTP 503');
  });

  it('escapes the IP in the URL', async () => {
    const { fn, urls } = fakeFetch(200, { country_name: 'X', city: 'Y' });

    await createIpapiCoProvider(fn).lookup('2001:db8::1', signal);
    expect(urls).toEqual(['https://ipapi.co/2001%3Adb8%3A%3A1/json/']);
  });
});

describe('GEO_PROVIDERS_DOWN (switchOffProviders)', () => {
  const real = (name: string) => ({ name, lookup: () => Promise.resolve({ country: 'India', city: 'Jaipur' }) });

  it('makes the named provider fail like a dead service, and leaves the others alone', async () => {
    const [a, b] = switchOffProviders([real('ip-api.com'), real('ipapi.co')], ['ip-api.com']);

    expect(a!.name).toBe('ip-api.com');
    await expect(a!.lookup('203.0.113.50', new AbortController().signal)).rejects.toThrow(
      'switched off by GEO_PROVIDERS_DOWN',
    );
    await expect(b!.lookup('203.0.113.50', new AbortController().signal)).resolves.toEqual({
      country: 'India',
      city: 'Jaipur',
    });
  });

  it('changes nothing when the list is empty', () => {
    const providers = [real('ip-api.com'), real('ipapi.co')];
    expect(switchOffProviders(providers, [])).toEqual(providers);
  });
});

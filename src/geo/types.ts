// What a geo provider tells us about an IP. Either part can be unknown.
export interface GeoResult {
  country: string | null;
  city: string | null;
}

// One external geo service. lookup() throws on any failure (down, slow, error, over its limit);
// the chain decides what to do next. The signal is aborted when the provider runs out of time.
export interface GeoProvider {
  readonly name: string;
  lookup(ip: string, signal: AbortSignal): Promise<GeoResult>;
}

// What the submission service uses. locate() never throws: if nobody can answer,
// everything is null and the submission is saved anyway.
export interface GeoLocation extends GeoResult {
  // Which provider answered, or null if none did (or the IP can't be located).
  source: string | null;
}

export interface GeoLookup {
  locate(ip: string): Promise<GeoLocation>;
}

export type FetchFn = typeof fetch;

import type { GeoProvider, GeoResult } from '../../src/geo/types';

export type FakeMode = 'answer' | 'down' | 'hang';

// A stand-in geo provider. Flip `mode` to make it answer, fail straight away ("down"),
// or never answer ("hang", to test the timeout). Records every IP it was asked about.
export class FakeGeoProvider implements GeoProvider {
  mode: FakeMode = 'answer';
  readonly calls: string[] = [];

  constructor(
    readonly name: string,
    private readonly answer: GeoResult,
  ) {}

  lookup(ip: string, signal: AbortSignal): Promise<GeoResult> {
    this.calls.push(ip);
    if (this.mode === 'down') return Promise.reject(new Error('connect ECONNREFUSED'));
    if (this.mode === 'hang') {
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    }
    return Promise.resolve(this.answer);
  }
}

export const answerA: GeoResult = { country: 'India', city: 'Jaipur' };
export const answerB: GeoResult = { country: 'India', city: 'Jaipur (from B)' };

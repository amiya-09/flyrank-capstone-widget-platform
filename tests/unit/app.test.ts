import request from 'supertest';
import { createApp } from '../../src/app';
import { unusedAuth, unusedDashboard, unusedPublicWidgets, unusedSubmissions, unusedWidgets } from '../helpers/fakes';

const fakes = {
  auth: unusedAuth,
  widgets: unusedWidgets,
  publicWidgets: unusedPublicWidgets,
  submissions: unusedSubmissions,
  dashboard: unusedDashboard,
};

const healthyDb = async (): Promise<void> => {};
const deadDb = async (): Promise<void> => {
  throw new Error('connection refused');
};

describe('app skeleton', () => {
  it('GET /health returns 200 when the database answers', async () => {
    const res = await request(createApp({ checkDatabase: healthyDb, ...fakes })).get('/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', database: 'up' });
  });

  it('GET /health returns 503 (not a crash) when the database is down', async () => {
    const res = await request(createApp({ checkDatabase: deadDb, ...fakes })).get('/health');

    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'degraded', database: 'down' });
  });

  it('unknown routes return a JSON 404', async () => {
    const res = await request(createApp({ checkDatabase: healthyDb, ...fakes })).get('/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('malformed JSON returns a JSON 400, never a 500', async () => {
    const res = await request(createApp({ checkDatabase: healthyDb, ...fakes }))
      .post('/anything')
      .set('Content-Type', 'application/json')
      .send('{"email": ');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('MALFORMED_JSON');
  });

  it('a body over 10kb returns a JSON 413, never a 500', async () => {
    const res = await request(createApp({ checkDatabase: healthyDb, ...fakes }))
      .post('/anything')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ message: 'x'.repeat(11 * 1024) }));

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('does not advertise Express in response headers', async () => {
    const res = await request(createApp({ checkDatabase: healthyDb, ...fakes })).get('/health');

    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

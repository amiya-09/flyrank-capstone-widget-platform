import request from 'supertest';
import { disconnectDatabase, prisma, resetDatabase } from '../helpers/db';
import { registerOwner, type TestOwner } from '../helpers/owners';
import { buildTestApp } from '../helpers/testApp';

const SITE = 'https://sweetcrumbs.test';

const signupForm = {
  type: 'signup_form',
  title: 'Get 10% off your first order!',
  buttonText: 'Subscribe',
  fields: [
    { name: 'email', label: 'Your email', kind: 'email', required: true },
    { name: 'firstName', label: 'First name', kind: 'text' },
  ],
  allowedOrigins: [SITE],
};

const goodData = { data: { email: 'visitor@example.com' } };

// Low limits so a burst is quick. TRUST_PROXY=1 lets each test pick the visitor IP with
// X-Forwarded-For, standing in for visitors on different networks.
function buildLimitedApp() {
  return buildTestApp({ trustProxy: 1, rateLimits: { perIpPerMinute: 3, perWidgetPerMinute: 5 } }).app;
}

let app: ReturnType<typeof buildLimitedApp>;
let owner: TestOwner;
let widgetId: string;

async function createWidget(): Promise<string> {
  const res = await request(app).post('/widgets').set(owner.auth).send(signupForm);
  if (res.status !== 201) throw new Error(`createWidget failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.widget.id;
}

function submitFrom(ip: string, id = widgetId, body: unknown = goodData) {
  return request(app)
    .post(`/submissions/${id}`)
    .set('Origin', SITE)
    .set('X-Forwarded-For', ip)
    .send(body as object);
}

beforeEach(async () => {
  await resetDatabase();
  app = buildLimitedApp(); // fresh app = fresh counters for every test
  owner = await registerOwner(app, 'owner@sweetcrumbs.test', 'Sweet Crumbs');
  widgetId = await createWidget();
});
afterAll(disconnectDatabase);

describe('rate limit per visitor IP', () => {
  it('lets 3 through, then answers 429 with Retry-After and stores nothing more', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) statuses.push((await submitFrom('198.51.100.7')).status);
    const blocked = await submitFrom('198.51.100.7');

    expect(statuses).toEqual([201, 201, 201]);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(blocked.headers['retry-after'])).toBeLessThanOrEqual(60);
    expect(blocked.headers['ratelimit-policy']).toMatch(/q=3; w=60/);
    expect(await prisma.submission.count()).toBe(3);
  });

  it('the 429 carries CORS headers, so the widget on the page can read it and show a message', async () => {
    for (let i = 0; i < 3; i++) await submitFrom('198.51.100.7');
    const blocked = await submitFrom('198.51.100.7');

    expect(blocked.status).toBe(429);
    expect(blocked.headers['access-control-allow-origin']).toBe(SITE);
  });

  it('keeps serving everyone else while one IP is blocked', async () => {
    for (let i = 0; i < 4; i++) await submitFrom('198.51.100.7');
    expect((await submitFrom('198.51.100.7')).status).toBe(429);

    const otherVisitor = await submitFrom('203.0.113.20');
    const health = await request(app).get('/health');
    const ownerApi = await request(app).get('/widgets').set(owner.auth);

    expect(otherVisitor.status).toBe(201);
    expect(health.status).toBe(200);
    expect(ownerApi.status).toBe(200);
  });

  it('counts bad requests too, so junk can not be sent without limit', async () => {
    for (let i = 0; i < 3; i++) {
      expect((await submitFrom('198.51.100.7', widgetId, { data: { email: 'not-an-email' } })).status).toBe(400);
    }

    expect((await submitFrom('198.51.100.7')).status).toBe(429);
  });

  it('counts sends to unknown widgets too (the limit runs before the database lookup)', async () => {
    for (let i = 0; i < 3; i++) {
      expect((await submitFrom('198.51.100.7', 'no-such-widget')).status).toBe(404);
    }

    expect((await submitFrom('198.51.100.7')).status).toBe(429);
  });

  it('does not count the browser preflight (OPTIONS)', async () => {
    for (let i = 0; i < 10; i++) {
      const res = await request(app)
        .options(`/submissions/${widgetId}`)
        .set('Origin', SITE)
        .set('X-Forwarded-For', '198.51.100.7')
        .set('Access-Control-Request-Method', 'POST');
      expect(res.status).toBe(204);
    }

    expect((await submitFrom('198.51.100.7')).status).toBe(201);
  });

  it('does not rate limit owner routes', async () => {
    for (let i = 0; i < 10; i++) {
      expect((await request(app).get('/widgets').set(owner.auth).set('X-Forwarded-For', '198.51.100.7')).status).toBe(200);
    }
  });
});

describe('rate limit per widget', () => {
  it('stops a flood spread over many IPs at 5 per minute, without blocking other widgets', async () => {
    const statuses: number[] = [];
    for (let i = 1; i <= 5; i++) statuses.push((await submitFrom(`192.0.2.${i}`)).status);
    const sixth = await submitFrom('192.0.2.99');

    expect(statuses).toEqual([201, 201, 201, 201, 201]);
    expect(sixth.status).toBe(429);
    expect(sixth.body.error.code).toBe('RATE_LIMITED');
    expect(sixth.headers['retry-after']).toBeDefined();
    expect(await prisma.submission.count()).toBe(5);

    const otherWidget = await createWidget();
    expect((await submitFrom('192.0.2.100', otherWidget)).status).toBe(201);
  });
});

describe('honeypot', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  it('a filled honeypot gets a normal-looking 201 but nothing is stored', async () => {
    const res = await submitFrom('198.51.100.7', widgetId, {
      data: { email: 'bot@spam.example', _hp: 'http://cheap-pills.example' },
    });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ submission: { id: expect.any(String), createdAt: expect.any(String) } });
    expect(res.body.submission.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await prisma.submission.count()).toBe(0);
  });

  it('looks exactly like a real success: same status, same keys, same CORS header', async () => {
    const real = await submitFrom('198.51.100.7');
    const bot = await submitFrom('198.51.100.8', widgetId, { data: { email: 'bot@spam.example', _hp: 'x' } });

    expect(bot.status).toBe(real.status);
    expect(Object.keys(bot.body.submission).sort()).toEqual(Object.keys(real.body.submission).sort());
    expect(bot.headers['access-control-allow-origin']).toBe(real.headers['access-control-allow-origin']);
    expect(bot.headers['content-type']).toBe(real.headers['content-type']);
  });

  it('a bot that also sends bad data still gets 201, so it learns nothing', async () => {
    const res = await submitFrom('198.51.100.7', widgetId, { data: { email: 'not-an-email', junk: 'yes', _hp: 'x' } });

    expect(res.status).toBe(201);
    expect(await prisma.submission.count()).toBe(0);
  });

  it('logs one line with the widget id and none of the submitted data', async () => {
    await submitFrom('198.51.100.7', widgetId, { data: { email: 'bot@spam.example', _hp: 'x' } });

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(`[spam] honeypot triggered widget=${widgetId}`);
    expect(String(warn.mock.calls[0]?.[0])).not.toContain('bot@spam.example');
  });

  it('an empty honeypot (a real visitor) is stored normally, without the hidden field', async () => {
    const res = await submitFrom('198.51.100.7', widgetId, { data: { email: 'visitor@example.com', _hp: '' } });

    expect(res.status).toBe(201);
    const row = await prisma.submission.findUniqueOrThrow({ where: { id: res.body.submission.id } });
    expect(row.data).toEqual({ email: 'visitor@example.com' });
    expect(warn).not.toHaveBeenCalled();
  });

  it('honeypot sends still count toward the rate limit', async () => {
    for (let i = 0; i < 3; i++) {
      await submitFrom('198.51.100.7', widgetId, { data: { email: 'bot@spam.example', _hp: 'x' } });
    }

    expect((await submitFrom('198.51.100.7')).status).toBe(429);
  });

  it('an owner can not create a real field with the honeypot name', async () => {
    const res = await request(app)
      .post('/widgets')
      .set(owner.auth)
      .send({ ...signupForm, fields: [...signupForm.fields, { name: '_hp', label: 'Sneaky', kind: 'text' }] });

    expect(res.status).toBe(400);
  });
});

import request from 'supertest';
import { disconnectDatabase, prisma, resetDatabase } from '../helpers/db';
import { registerOwner, type TestOwner } from '../helpers/owners';
import { buildTestApp } from '../helpers/testApp';

const { app } = buildTestApp();

const BAKERY_SITE = 'https://sweetcrumbs.test';
const OTHER_SITE = 'https://evil.test';

const signupForm = {
  type: 'signup_form',
  title: 'Get 10% off your first order!',
  buttonText: 'Subscribe',
  fields: [
    { name: 'email', label: 'Your email', kind: 'email', required: true },
    { name: 'firstName', label: 'First name', kind: 'text', maxLength: 20 },
    { name: 'phone', label: 'Phone', kind: 'tel' },
  ],
  allowedOrigins: [BAKERY_SITE],
};

let bakery: TestOwner;
let widgetId: string;

async function createWidget(owner: TestOwner, body: Record<string, unknown> = signupForm): Promise<string> {
  const res = await request(app).post('/widgets').set(owner.auth).send(body);
  if (res.status !== 201) throw new Error(`createWidget failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.widget.id;
}

function submit(id: string, origin: string | null = BAKERY_SITE) {
  const req = request(app).post(`/submissions/${id}`);
  return origin ? req.set('Origin', origin) : req;
}

function preflight(id: string, origin: string) {
  return request(app)
    .options(`/submissions/${id}`)
    .set('Origin', origin)
    .set('Access-Control-Request-Method', 'POST')
    .set('Access-Control-Request-Headers', 'content-type,idempotency-key');
}

const goodData = { data: { email: 'visitor@example.com', firstName: 'Riya' } };

beforeEach(async () => {
  await resetDatabase();
  bakery = await registerOwner(app, 'owner@sweetcrumbs.test', 'Sweet Crumbs');
  widgetId = await createWidget(bakery);
});
afterAll(disconnectDatabase);

describe('CORS preflight (the browser asks before sending)', () => {
  it('answers 204 for an allowed website, echoing its origin with the allowed method and headers', async () => {
    const res = await preflight(widgetId, BAKERY_SITE);

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(BAKERY_SITE);
    expect(res.headers['access-control-allow-methods']).toBe('POST');
    expect(res.headers['access-control-allow-headers']).toBe('Content-Type,Idempotency-Key');
    expect(res.headers['access-control-max-age']).toBe('600');
    expect(res.headers.vary).toMatch(/Origin/);
  });

  it('refuses a website that is not on the allowed list (403, no CORS headers)', async () => {
    const res = await preflight(widgetId, OTHER_SITE);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('allows any website when the owner left the list empty', async () => {
    const openWidget = await createWidget(bakery, { ...signupForm, allowedOrigins: [] });

    const res = await preflight(openWidget, OTHER_SITE);

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(OTHER_SITE);
  });

  it('returns 404 for a widget that does not exist', async () => {
    const res = await preflight('no-such-widget', BAKERY_SITE);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('WIDGET_NOT_FOUND');
  });
});

describe('POST /submissions/:widgetId stores a valid submission', () => {
  it('returns 201 with the CORS header and stores the row linked to the right widget and owner', async () => {
    const res = await submit(widgetId).send(goodData);

    expect(res.status).toBe(201);
    expect(res.headers['access-control-allow-origin']).toBe(BAKERY_SITE);
    expect(res.body.submission).toEqual({ id: expect.any(String), createdAt: expect.any(String) });

    const row = await prisma.submission.findUniqueOrThrow({
      where: { id: res.body.submission.id },
      include: { widget: { select: { ownerId: true } } },
    });
    expect(row.widgetId).toBe(widgetId);
    expect(row.widget.ownerId).toBe(bakery.id);
    expect(row.data).toEqual({ email: 'visitor@example.com', firstName: 'Riya' });
    expect(row.ipAddress).toMatch(/^(127\.0\.0\.1|::1)$/);
    expect(row.country).toBeNull();
    expect(row.city).toBeNull();
  });

  it('accepts a request with no Origin header (not a browser, CORS does not apply)', async () => {
    const res = await submit(widgetId, null).send(goodData);

    expect(res.status).toBe(201);
    expect(await prisma.submission.count()).toBe(1);
  });

  it('trims values and treats an empty optional field as not filled in', async () => {
    const res = await submit(widgetId).send({ data: { email: '  visitor@example.com ', firstName: '' } });

    expect(res.status).toBe(201);
    const row = await prisma.submission.findUniqueOrThrow({ where: { id: res.body.submission.id } });
    expect(row.data).toEqual({ email: 'visitor@example.com' });
  });

  it('only returns the id and time, never the stored data or IP', async () => {
    const res = await submit(widgetId).send(goodData);

    expect(Object.keys(res.body.submission).sort()).toEqual(['createdAt', 'id']);
  });

  it('refuses a POST from a website that is not allowed and stores nothing', async () => {
    const res = await submit(widgetId, OTHER_SITE).send(goodData);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
    expect(await prisma.submission.count()).toBe(0);
  });

  it('returns 404 for an unknown widget', async () => {
    const res = await submit('no-such-widget').send(goodData);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('WIDGET_NOT_FOUND');
  });

  it('returns 404 for a widget the owner switched off', async () => {
    await request(app).patch(`/widgets/${widgetId}`).set(bakery.auth).send({ isActive: false }).expect(200);

    const res = await submit(widgetId).send(goodData);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('WIDGET_NOT_FOUND');
    expect(await prisma.submission.count()).toBe(0);
  });
});

describe('bad input gets a clean 4xx, never a 500', () => {
  it('malformed JSON returns 400 MALFORMED_JSON (with CORS headers so the widget can read it)', async () => {
    const res = await submit(widgetId).set('Content-Type', 'application/json').send('{"data": {"email": ');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('MALFORMED_JSON');
    expect(res.headers['access-control-allow-origin']).toBe(BAKERY_SITE);
  });

  it('a body over 10 KB returns 413 PAYLOAD_TOO_LARGE and stores nothing', async () => {
    const res = await submit(widgetId)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ data: { email: 'visitor@example.com', firstName: 'x'.repeat(11 * 1024) } }));

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(await prisma.submission.count()).toBe(0);
  });

  it('a non-JSON body returns 415', async () => {
    const res = await submit(widgetId).type('form').send('email=visitor@example.com');

    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  it.each([
    ['the required email is missing', { data: { firstName: 'Riya' } }, 'data.email', 'This field is required'],
    ['the required email is empty', { data: { email: '   ' } }, 'data.email', 'This field is required'],
    ['the email is not an email', { data: { email: 'not-an-email' } }, 'data.email', 'Must be a valid email address'],
    ['a value is not text', { data: { email: 42 } }, 'data.email', 'Must be text'],
    ['a value is too long', { data: { email: 'a@b.co', firstName: 'x'.repeat(21) } }, 'data.firstName', 'At most 20 characters'],
    ['the phone is not a phone number', { data: { email: 'a@b.co', phone: 'call me' } }, 'data.phone', 'Must be a phone number'],
    ['a field the widget does not have is sent', { data: { email: 'a@b.co', isAdmin: 'yes' } }, 'data.isAdmin', 'This form has no such field'],
    ['there is no data object', { email: 'a@b.co' }, 'email', 'Only "data" is allowed at the top level'],
    ['data is not an object', { data: 'a@b.co' }, 'data', 'data must be an object with the form fields'],
  ])('returns 400 when %s', async (_case, body, field, message) => {
    const res = await submit(widgetId).send(body);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toEqual(expect.arrayContaining([{ field, message }]));
    expect(await prisma.submission.count()).toBe(0);
  });

  it('returns 400 when the body is a JSON array instead of an object', async () => {
    const res = await submit(widgetId).send([goodData]);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toEqual([{ field: '', message: 'Body must be a JSON object' }]);
  });
});

describe('Idempotency-Key: a double click or retry is stored once', () => {
  const key = 'f3b0c442-98fc-4c1c-9e5a-1d2b3c4d5e6f';

  it('a repeat with the same key and data returns the same submission and stores one row', async () => {
    const first = await submit(widgetId).set('Idempotency-Key', key).send(goodData);
    const second = await submit(widgetId).set('Idempotency-Key', key).send(goodData);

    expect(first.status).toBe(201);
    expect(first.headers['idempotent-replayed']).toBeUndefined();
    expect(second.status).toBe(201);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.body.submission.id).toBe(first.body.submission.id);
    expect(await prisma.submission.count()).toBe(1);
  });

  it('the same data sent in a different key order still counts as a repeat', async () => {
    await submit(widgetId).set('Idempotency-Key', key).send({ data: { email: 'a@b.co', firstName: 'Riya' } });
    const res = await submit(widgetId).set('Idempotency-Key', key).send({ data: { firstName: 'Riya', email: 'a@b.co' } });

    expect(res.status).toBe(201);
    expect(res.headers['idempotent-replayed']).toBe('true');
  });

  it('reusing a key with different data returns 422 and stores nothing new', async () => {
    await submit(widgetId).set('Idempotency-Key', key).send(goodData);
    const res = await submit(widgetId).set('Idempotency-Key', key).send({ data: { email: 'someone-else@example.com' } });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(await prisma.submission.count()).toBe(1);
  });

  it('two copies sent at the same instant are stored once', async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () => submit(widgetId).set('Idempotency-Key', key).send(goodData)),
    );

    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    expect(new Set(results.map((r) => r.body.submission.id)).size).toBe(1);
    expect(await prisma.submission.count()).toBe(1);
  });

  it('the same key on two different widgets does not clash', async () => {
    const otherWidget = await createWidget(bakery);

    await submit(widgetId).set('Idempotency-Key', key).send(goodData).expect(201);
    const res = await submit(otherWidget).set('Idempotency-Key', key).send(goodData);

    expect(res.status).toBe(201);
    expect(res.headers['idempotent-replayed']).toBeUndefined();
    expect(await prisma.submission.count()).toBe(2);
  });

  it('without a key, two sends are two rows', async () => {
    await submit(widgetId).send(goodData).expect(201);
    await submit(widgetId).send(goodData).expect(201);

    expect(await prisma.submission.count()).toBe(2);
  });

  it('a badly formed key returns 400', async () => {
    const res = await submit(widgetId).set('Idempotency-Key', 'short').send(goodData);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_IDEMPOTENCY_KEY');
    expect(await prisma.submission.count()).toBe(0);
  });
});

describe('visitor IP address', () => {
  it('ignores X-Forwarded-For by default, so a visitor cannot fake their IP', async () => {
    const res = await submit(widgetId).set('X-Forwarded-For', '203.0.113.9').send(goodData);

    const row = await prisma.submission.findUniqueOrThrow({ where: { id: res.body.submission.id } });
    expect(row.ipAddress).not.toBe('203.0.113.9');
  });

  it('uses X-Forwarded-For when TRUST_PROXY says one proxy sits in front', async () => {
    const proxied = buildTestApp({ trustProxy: 1 }).app;

    const res = await request(proxied)
      .post(`/submissions/${widgetId}`)
      .set('X-Forwarded-For', '203.0.113.9')
      .send(goodData);

    const row = await prisma.submission.findUniqueOrThrow({ where: { id: res.body.submission.id } });
    expect(row.ipAddress).toBe('203.0.113.9');
  });
});

describe('owner sets the allowed websites on the widget', () => {
  it('stores origins in a normal form and removes duplicates', async () => {
    const res = await request(app)
      .post('/widgets')
      .set(bakery.auth)
      .send({ ...signupForm, allowedOrigins: ['https://SweetCrumbs.test/', 'https://sweetcrumbs.test', 'http://localhost:5173'] });

    expect(res.status).toBe(201);
    expect(res.body.widget.allowedOrigins).toEqual(['https://sweetcrumbs.test', 'http://localhost:5173']);
  });

  it.each([
    ['a path', 'https://sweetcrumbs.test/shop'],
    ['not a URL', 'sweetcrumbs'],
    ['a non-web scheme', 'ftp://sweetcrumbs.test'],
  ])('rejects an origin with %s', async (_case, origin) => {
    const res = await request(app)
      .post('/widgets')
      .set(bakery.auth)
      .send({ ...signupForm, allowedOrigins: [origin] });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('an owner can change the list later and it takes effect right away', async () => {
    await request(app).patch(`/widgets/${widgetId}`).set(bakery.auth).send({ allowedOrigins: [OTHER_SITE] }).expect(200);

    expect((await preflight(widgetId, BAKERY_SITE)).status).toBe(403);
    expect((await preflight(widgetId, OTHER_SITE)).status).toBe(204);
  });
});

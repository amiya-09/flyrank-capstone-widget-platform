import request from 'supertest';
import { disconnectDatabase, resetDatabase } from '../helpers/db';
import { registerOwner, type TestOwner } from '../helpers/owners';
import { buildTestApp } from '../helpers/testApp';

const { app } = buildTestApp();

const BAKERY_SITE = 'https://sweetcrumbs.test';
const OTHER_SITE = 'https://evil.test';

const signupForm = {
  type: 'signup_form',
  title: 'Get 10% off your first order!',
  description: 'One email a week, no spam.',
  buttonText: 'Subscribe',
  fields: [
    { name: 'email', label: 'Your email', kind: 'email', required: true },
    { name: 'firstName', label: 'First name', kind: 'text', maxLength: 20 },
  ],
  displayOptions: { position: 'inline', primaryColor: '#e11d48' },
};

let bakery: TestOwner;
let widgetId: string;

async function createWidget(owner: TestOwner, body: Record<string, unknown> = signupForm): Promise<string> {
  const res = await request(app).post('/widgets').set(owner.auth).send(body);
  if (res.status !== 201) throw new Error(`createWidget failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.widget.id;
}

function getConfig(id: string) {
  return request(app).get(`/widgets/${id}/config`);
}

beforeEach(async () => {
  await resetDatabase();
  bakery = await registerOwner(app, 'owner@sweetcrumbs.test', 'Sweet Crumbs');
  widgetId = await createWidget(bakery);
});
afterAll(disconnectDatabase);

describe('GET /widgets/:id/config (public, cached)', () => {
  it('returns what the widget needs to draw itself, with no login', async () => {
    const res = await getConfig(widgetId);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.body).toEqual({
      widget: {
        id: widgetId,
        type: 'signup_form',
        title: 'Get 10% off your first order!',
        description: 'One email a week, no spam.',
        buttonText: 'Subscribe',
        fields: [
          { name: 'email', label: 'Your email', kind: 'email', required: true, maxLength: 255 },
          { name: 'firstName', label: 'First name', kind: 'text', required: false, maxLength: 20 },
        ],
        displayOptions: { position: 'inline', primaryColor: '#e11d48', successMessage: "Thanks! You're on the list." },
      },
      submitPath: `/submissions/${widgetId}`,
    });
  });

  it('never includes owner data or private settings', async () => {
    const res = await getConfig(widgetId);
    const text = JSON.stringify(res.body);

    expect(text).not.toContain(bakery.id);
    expect(text).not.toContain('sweetcrumbs.test');
    for (const key of ['ownerId', 'owner', 'isActive', 'allowedOrigins', 'createdAt', 'updatedAt']) {
      expect(res.body.widget).not.toHaveProperty(key);
    }
  });

  it('may be cached for 60 seconds and reused while it refreshes', async () => {
    const res = await getConfig(widgetId);

    expect(res.headers['cache-control']).toBe('public, max-age=60, stale-while-revalidate=300');
    expect(res.headers.etag).toEqual(expect.any(String));
  });

  it('answers 304 with no body when the browser already has the current copy', async () => {
    const first = await getConfig(widgetId);

    const again = await getConfig(widgetId).set('If-None-Match', first.headers.etag as string);

    expect(again.status).toBe(304);
    expect(again.text).toBe('');
    expect(again.headers['cache-control']).toBe('public, max-age=60, stale-while-revalidate=300');
  });

  it("a change by the owner gives a new ETag, so the old copy is not reused", async () => {
    const before = await getConfig(widgetId);
    await request(app).patch(`/widgets/${widgetId}`).set(bakery.auth).send({ buttonText: 'Join now' }).expect(200);

    const after = await getConfig(widgetId).set('If-None-Match', before.headers.etag as string);

    expect(after.status).toBe(200);
    expect(after.body.widget.buttonText).toBe('Join now');
    expect(after.headers.etag).not.toBe(before.headers.etag);
  });

  it.each([
    ['an id that does not exist', () => '00000000-0000-4000-8000-000000000000'],
    ['a junk id', () => 'not-a-uuid'],
  ])('returns a JSON 404 for %s', async (_label, id) => {
    const res = await getConfig(id());

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('WIDGET_NOT_FOUND');
  });

  it('returns 404 once the owner switches the widget off, and again once it is deleted', async () => {
    await request(app).patch(`/widgets/${widgetId}`).set(bakery.auth).send({ isActive: false }).expect(200);
    expect((await getConfig(widgetId)).status).toBe(404);

    await request(app).delete(`/widgets/${widgetId}`).set(bakery.auth).expect(204);
    expect((await getConfig(widgetId)).status).toBe(404);
  });

  it('lets any website read it when the owner has not restricted origins', async () => {
    const res = await getConfig(widgetId).set('Origin', OTHER_SITE);

    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe(OTHER_SITE);
    expect(res.headers.vary).toMatch(/Origin/);
  });

  it('only answers the allowed websites when the owner restricted origins', async () => {
    await request(app).patch(`/widgets/${widgetId}`).set(bakery.auth).send({ allowedOrigins: [BAKERY_SITE] }).expect(200);

    const allowed = await getConfig(widgetId).set('Origin', BAKERY_SITE);
    const blocked = await getConfig(widgetId).set('Origin', OTHER_SITE);

    expect(allowed.status).toBe(200);
    expect(allowed.headers['access-control-allow-origin']).toBe(BAKERY_SITE);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
    expect(blocked.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('the embed snippet and the script behind it', () => {
  it("the snippet's script URL serves the loader, which points to the versioned widget", async () => {
    const embed = await request(app).get(`/widgets/${widgetId}/embed`).set(bakery.auth).expect(200);
    const scriptUrl = new URL(embed.body.scriptUrl as string);

    const loader = await request(app).get(scriptUrl.pathname + scriptUrl.search);

    expect(loader.status).toBe(200);
    expect(loader.headers['content-type']).toBe('application/javascript; charset=utf-8');
    const bundlePath = /"(\/widget\/[a-f0-9]{12}\/widget\.js)"/.exec(loader.text)?.[1];
    expect(bundlePath).toBeDefined();

    const bundle = await request(app).get(bundlePath as string);

    expect(bundle.status).toBe(200);
    expect(bundle.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(bundle.text).toContain('FlyRankWidgetQueue');
  });
});

import request from 'supertest';
import { disconnectDatabase, prisma, resetDatabase } from '../helpers/db';
import { registerOwner, type TestOwner } from '../helpers/owners';
import { buildTestApp, TEST_PUBLIC_BASE_URL } from '../helpers/testApp';

const { app } = buildTestApp();

const signupForm = {
  type: 'signup_form',
  title: 'Get 10% off your first order!',
  description: 'Join the Sweet Crumbs list.',
  buttonText: 'Subscribe',
  fields: [
    { name: 'email', label: 'Your email', kind: 'email', required: true },
    { name: 'firstName', label: 'First name', kind: 'text' },
  ],
};

let bakery: TestOwner;
let rival: TestOwner;

async function createWidget(owner: TestOwner, body: Record<string, unknown> = signupForm) {
  return request(app).post('/widgets').set(owner.auth).send(body);
}

beforeEach(async () => {
  await resetDatabase();
  bakery = await registerOwner(app, 'owner@sweetcrumbs.test', 'Sweet Crumbs');
  rival = await registerOwner(app, 'owner@rivalbakes.test', 'Rival Bakes');
});
afterAll(disconnectDatabase);

describe('every widget route needs a login', () => {
  it.each([
    ['POST', '/widgets'],
    ['GET', '/widgets'],
    ['GET', '/widgets/some-id'],
    ['PATCH', '/widgets/some-id'],
    ['DELETE', '/widgets/some-id'],
    ['GET', '/widgets/some-id/embed'],
  ])('%s %s returns 401 without a token', async (method, path) => {
    const res = await request(app)[method.toLowerCase() as 'get'](path).send({});

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('MISSING_TOKEN');
  });

  it('returns 401 with a bad token and creates nothing', async () => {
    const res = await request(app).post('/widgets').set('Authorization', 'Bearer forged.token.here').send(signupForm);

    expect(res.status).toBe(401);
    await expect(prisma.widget.count()).resolves.toBe(0);
  });
});

describe('create, read, update, delete', () => {
  it('POST /widgets creates a widget with defaults and returns its embed snippet', async () => {
    const res = await createWidget(bakery);

    expect(res.status).toBe(201);
    const { widget } = res.body;
    expect(widget).toMatchObject({
      type: 'signup_form',
      title: signupForm.title,
      isActive: true,
      displayOptions: { position: 'bottom-right', primaryColor: '#2563eb', successMessage: "Thanks! You're on the list." },
    });
    expect(widget.fields[1]).toEqual({ name: 'firstName', label: 'First name', kind: 'text', required: false, maxLength: 255 });
    expect(widget.ownerId).toBeUndefined();
    expect(widget.embed.scriptUrl).toBe(`${TEST_PUBLIC_BASE_URL}/widget.js?id=${widget.id}`);
    expect(widget.embed.snippet).toBe(`<script src="${TEST_PUBLIC_BASE_URL}/widget.js?id=${widget.id}" async></script>`);

    const row = await prisma.widget.findUniqueOrThrow({ where: { id: widget.id } });
    expect(row.ownerId).toBe(bakery.id);
  });

  it('GET /widgets lists my widgets, newest first', async () => {
    const first = await createWidget(bakery, { ...signupForm, title: 'First' });
    const second = await createWidget(bakery, { ...signupForm, title: 'Second' });

    const res = await request(app).get('/widgets').set(bakery.auth);

    expect(res.status).toBe(200);
    expect(res.body.widgets.map((w: { id: string }) => w.id)).toEqual([second.body.widget.id, first.body.widget.id]);
  });

  it('GET /widgets/:id returns one of my widgets', async () => {
    const { body } = await createWidget(bakery);

    const res = await request(app).get(`/widgets/${body.widget.id}`).set(bakery.auth);

    expect(res.status).toBe(200);
    expect(res.body.widget.id).toBe(body.widget.id);
  });

  it('PATCH /widgets/:id changes only what is sent and merges displayOptions', async () => {
    const { body } = await createWidget(bakery);

    const res = await request(app)
      .patch(`/widgets/${body.widget.id}`)
      .set(bakery.auth)
      .send({ title: 'Now 15% off!', isActive: false, displayOptions: { primaryColor: '#ff6600' } });

    expect(res.status).toBe(200);
    expect(res.body.widget).toMatchObject({
      title: 'Now 15% off!',
      isActive: false,
      buttonText: 'Subscribe',
      displayOptions: { position: 'bottom-right', primaryColor: '#ff6600' },
    });
    expect(new Date(res.body.widget.updatedAt).getTime()).toBeGreaterThan(new Date(body.widget.updatedAt).getTime());
  });

  it('PATCH can clear the description with null', async () => {
    const { body } = await createWidget(bakery);

    const res = await request(app).patch(`/widgets/${body.widget.id}`).set(bakery.auth).send({ description: null });

    expect(res.status).toBe(200);
    expect(res.body.widget.description).toBeNull();
  });

  it('DELETE /widgets/:id returns 204 and deletes the widget and its submissions', async () => {
    const { body } = await createWidget(bakery);
    await prisma.submission.create({
      data: { widgetId: body.widget.id, data: { email: 'fan@example.com' }, ipAddress: '203.0.113.7' },
    });

    const res = await request(app).delete(`/widgets/${body.widget.id}`).set(bakery.auth);

    expect(res.status).toBe(204);
    await expect(prisma.widget.count()).resolves.toBe(0);
    await expect(prisma.submission.count()).resolves.toBe(0);
    const again = await request(app).get(`/widgets/${body.widget.id}`).set(bakery.auth);
    expect(again.status).toBe(404);
  });

  it('GET /widgets/:id/embed returns the snippet for that widget', async () => {
    const { body } = await createWidget(bakery);

    const res = await request(app).get(`/widgets/${body.widget.id}/embed`).set(bakery.auth);

    expect(res.status).toBe(200);
    expect(res.body).toEqual(body.widget.embed);
    expect(res.body.snippet).toContain(`id=${body.widget.id}`);
  });

  it('returns 404 for a widget id that does not exist, including junk ids', async () => {
    for (const id of ['3f0c8f9e-0000-4000-8000-000000000000', 'not-a-uuid', "'; DROP TABLE \"Widget\"; --"]) {
      const res = await request(app).get(`/widgets/${encodeURIComponent(id)}`).set(bakery.auth);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('WIDGET_NOT_FOUND');
    }
  });
});

describe('validation', () => {
  it.each([
    ['missing required fields', {}, ['type', 'title', 'buttonText', 'fields']],
    ['an unknown type', { ...signupForm, type: 'chatbot' }, ['type']],
    ['no form fields', { ...signupForm, fields: [] }, ['fields']],
    ['more than 10 fields', { ...signupForm, fields: Array.from({ length: 11 }, (_, i) => ({ name: `f${i}`, label: 'F', kind: 'text' })) }, ['fields']],
    ['duplicate field names', { ...signupForm, fields: [{ name: 'email', label: 'A', kind: 'email' }, { name: 'Email', label: 'B', kind: 'text' }] }, ['fields']],
    ['a field name starting with _ (reserved)', { ...signupForm, fields: [{ name: 'email', label: 'A', kind: 'email' }, { name: '_hp', label: 'B', kind: 'text' }] }, ['fields.1.name']],
    ['a bad colour', { ...signupForm, displayOptions: { primaryColor: 'red' } }, ['displayOptions.primaryColor']],
    ['an ownerId in the body', { ...signupForm, ownerId: 'someone-else' }, ['ownerId']],
  ])('POST /widgets returns 400 for %s', async (_label, body, fields) => {
    const res = await createWidget(bakery, body);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    const reported = (res.body.error.details as { field: string }[]).map((d) => d.field);
    expect(reported).toEqual(expect.arrayContaining(fields));
    await expect(prisma.widget.count()).resolves.toBe(0);
  });

  it('a signup_form must have an email field', async () => {
    const res = await createWidget(bakery, { ...signupForm, fields: [{ name: 'name', label: 'Name', kind: 'text' }] });

    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([{ field: 'fields', message: 'A signup_form widget needs at least one email field' }]);
  });

  it('a cta widget does not need an email field', async () => {
    const res = await createWidget(bakery, { ...signupForm, type: 'cta', fields: [{ name: 'name', label: 'Name', kind: 'text' }] });

    expect(res.status).toBe(201);
  });

  it('PATCH checks the email rule against the merged widget', async () => {
    const { body } = await createWidget(bakery, { ...signupForm, type: 'cta', fields: [{ name: 'name', label: 'Name', kind: 'text' }] });

    const res = await request(app).patch(`/widgets/${body.widget.id}`).set(bakery.auth).send({ type: 'signup_form' });

    expect(res.status).toBe(400);
    const row = await prisma.widget.findUniqueOrThrow({ where: { id: body.widget.id } });
    expect(row.type).toBe('cta');
  });

  it('PATCH returns 400 for an empty body or an ownerId', async () => {
    const { body } = await createWidget(bakery);

    const empty = await request(app).patch(`/widgets/${body.widget.id}`).set(bakery.auth).send({});
    const steal = await request(app).patch(`/widgets/${body.widget.id}`).set(bakery.auth).send({ ownerId: rival.id });

    expect(empty.status).toBe(400);
    expect(steal.status).toBe(400);
    const row = await prisma.widget.findUniqueOrThrow({ where: { id: body.widget.id } });
    expect(row.ownerId).toBe(bakery.id);
  });
});

describe("tenant isolation: one owner can never touch another owner's widgets", () => {
  let bakeryWidgetId: string;

  beforeEach(async () => {
    const { body } = await createWidget(bakery);
    bakeryWidgetId = body.widget.id;
  });

  it("GET /widgets shows only the caller's widgets", async () => {
    await createWidget(rival, { ...signupForm, title: 'Rival widget' });

    const bakeryList = await request(app).get('/widgets').set(bakery.auth);
    const rivalList = await request(app).get('/widgets').set(rival.auth);

    expect(bakeryList.body.widgets.map((w: { title: string }) => w.title)).toEqual([signupForm.title]);
    expect(rivalList.body.widgets.map((w: { title: string }) => w.title)).toEqual(['Rival widget']);
  });

  it.each([
    ['GET', ''],
    ['GET', '/embed'],
    ['PATCH', ''],
    ['DELETE', ''],
  ])("%s /widgets/:id%s on someone else's widget returns 404, not 403", async (method, suffix) => {
    const res = await request(app)
      [method.toLowerCase() as 'get'](`/widgets/${bakeryWidgetId}${suffix}`)
      .set(rival.auth)
      .send({ title: 'Hacked' });

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('WIDGET_NOT_FOUND');
  });

  it("the other owner's attempts leave the widget exactly as it was", async () => {
    const before = await prisma.widget.findUniqueOrThrow({ where: { id: bakeryWidgetId } });

    await request(app).patch(`/widgets/${bakeryWidgetId}`).set(rival.auth).send({ title: 'Hacked', isActive: false });
    await request(app).delete(`/widgets/${bakeryWidgetId}`).set(rival.auth);

    const after = await prisma.widget.findUniqueOrThrow({ where: { id: bakeryWidgetId } });
    expect(after).toEqual(before);
  });

  it("a missing widget and someone else's widget give the exact same answer", async () => {
    const someoneElses = await request(app).get(`/widgets/${bakeryWidgetId}`).set(rival.auth);
    const missing = await request(app).get('/widgets/3f0c8f9e-0000-4000-8000-000000000000').set(rival.auth);

    expect(someoneElses.status).toBe(missing.status);
    expect(someoneElses.body).toEqual(missing.body);
  });
});

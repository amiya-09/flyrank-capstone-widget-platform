import request from 'supertest';
import { DEMO_OWNER, seedDemoData } from '../../src/seed/demoData';
import { disconnectDatabase, prisma, resetDatabase } from '../helpers/db';
import { registerOwner } from '../helpers/owners';
import { buildTestApp } from '../helpers/testApp';

const NOW = new Date('2026-12-21T15:00:00.000Z');
const BAKERY_SITE = 'http://localhost:4000';
const { app } = buildTestApp({ now: () => NOW });

function seed() {
  return seedDemoData(prisma, { bcryptRounds: 4, customerSiteOrigin: BAKERY_SITE, now: NOW });
}

async function demoLogin(): Promise<{ Authorization: string }> {
  const res = await request(app)
    .post('/auth/login')
    .send({ email: DEMO_OWNER.email, password: DEMO_OWNER.password });
  expect(res.status).toBe(200);
  return { Authorization: `Bearer ${res.body.token}` };
}

beforeEach(resetDatabase);
afterAll(disconnectDatabase);

describe('Demo seed', () => {
  it('creates a demo owner who can log in with the printed password', async () => {
    const result = await seed();

    const auth = await demoLogin();
    const me = await request(app).get('/auth/me').set(auth);
    expect(me.body.owner).toMatchObject({ id: result.ownerId, companyName: 'Sweet Crumbs Bakery' });
  });

  it('creates two valid widgets the owner sees through the API, newest first', async () => {
    const result = await seed();
    const auth = await demoLogin();

    const res = await request(app).get('/widgets').set(auth);
    expect(res.status).toBe(200);
    expect(res.body.widgets.map((w: { title: string }) => w.title)).toEqual([
      'Order a custom cake',
      'Fresh bakes newsletter',
    ]);
    expect(result.widgets.map((w) => w.title)).toEqual(['Fresh bakes newsletter', 'Order a custom cake']);

    // Inside one transaction the database's now() is the same for every row, so without
    // explicit times both widgets would tie and "newest first" would be a coin toss.
    const widgets = await prisma.widget.findMany({ orderBy: { createdAt: 'asc' } });
    const oldestSubmission = await prisma.submission.findFirst({ orderBy: { createdAt: 'asc' } });
    expect(widgets[0]!.createdAt.getTime()).toBeLessThan(widgets[1]!.createdAt.getTime());
    expect(widgets[1]!.createdAt.getTime()).toBeLessThan(oldestSubmission!.createdAt.getTime());
  });

  it('gives the dashboard real numbers: 12 submissions, unknown locations, and email results', async () => {
    await seed();
    const auth = await demoLogin();

    const res = await request(app).get('/dashboard/stats?days=7').set(auth);
    expect(res.status).toBe(200);
    expect(res.body.totals).toEqual({ allTime: 12, inPeriod: 12 });
    expect(res.body.perWidget.map((w: { allTime: number }) => w.allTime).sort()).toEqual([4, 8]);
    expect(res.body.countries).toContainEqual({ country: 'India', count: 5 });
    // Three visitors arrived while "every geo provider was down": stored with no location.
    expect(res.body.countries).toContainEqual({ country: null, count: 3 });
    expect(res.body.emails).toEqual({ pending: 0, sent: 10, failed: 2, skipped: 0 });
  });

  it('lets the bakery page load the newsletter widget, but not another website', async () => {
    const result = await seed();
    const newsletter = result.widgets[0]!.id;

    const fromBakery = await request(app).get(`/widgets/${newsletter}/config`).set('Origin', BAKERY_SITE);
    expect(fromBakery.status).toBe(200);
    expect(fromBakery.headers['access-control-allow-origin']).toBe(BAKERY_SITE);

    const fromElsewhere = await request(app)
      .get(`/widgets/${newsletter}/config`)
      .set('Origin', 'https://evil.example');
    expect(fromElsewhere.status).toBe(403);
  });

  it('can be run twice: same data again, not doubled', async () => {
    await seed();
    const second = await seed();

    expect(await prisma.user.count({ where: { email: DEMO_OWNER.email } })).toBe(1);
    expect(await prisma.widget.count()).toBe(2);
    expect(await prisma.submission.count()).toBe(12);
    expect(await prisma.widget.count({ where: { ownerId: second.ownerId } })).toBe(2);
  });

  it("never touches another owner's data", async () => {
    const other = await registerOwner(app, 'owner@other.test');
    const created = await request(app)
      .post('/widgets')
      .set(other.auth)
      .send({
        type: 'cta',
        title: 'Book a demo',
        buttonText: 'Book',
        fields: [{ name: 'email', label: 'Email', kind: 'email', required: true }],
      });
    expect(created.status).toBe(201);

    await seed();
    await seed();

    const res = await request(app).get('/widgets').set(other.auth);
    expect(res.body.widgets).toHaveLength(1);
    expect(res.body.widgets[0].title).toBe('Book a demo');
  });
});

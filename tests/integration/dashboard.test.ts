import type { NotificationStatus } from '@prisma/client';
import request from 'supertest';
import { disconnectDatabase, prisma, resetDatabase } from '../helpers/db';
import { registerOwner, type TestOwner } from '../helpers/owners';
import { buildTestApp } from '../helpers/testApp';

// A fixed clock: "today" is 21 December 2026 (UTC) for every stats test.
const NOW = new Date('2026-12-21T15:00:00.000Z');
const { app } = buildTestApp({ now: () => NOW });

const signupForm = {
  type: 'signup_form',
  title: 'Get 10% off your first order!',
  buttonText: 'Subscribe',
  fields: [{ name: 'email', label: 'Your email', kind: 'email', required: true }],
};

let bakery: TestOwner;
let rival: TestOwner;

async function createWidget(owner: TestOwner, title = signupForm.title): Promise<string> {
  const res = await request(app).post('/widgets').set(owner.auth).send({ ...signupForm, title });
  if (res.status !== 201) throw new Error(`createWidget failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.widget.id;
}

// Writes a submission straight into the database, so tests control its time, place and email status.
async function addSubmission(
  widgetId: string,
  options: {
    createdAt?: Date;
    email?: string;
    country?: string | null;
    city?: string | null;
    notificationStatus?: NotificationStatus;
  } = {},
): Promise<string> {
  const row = await prisma.submission.create({
    data: {
      widgetId,
      data: { email: options.email ?? 'visitor@example.com' },
      ipAddress: '203.0.113.7',
      createdAt: options.createdAt ?? NOW,
      country: options.country ?? null,
      city: options.city ?? null,
      geoSource: options.country ? 'ip-api.com' : null,
      notificationStatus: options.notificationStatus ?? 'pending',
    },
  });
  return row.id;
}

function at(iso: string): Date {
  return new Date(iso);
}

function listSubmissions(owner: TestOwner, widgetId: string, query = '') {
  return request(app).get(`/widgets/${widgetId}/submissions${query}`).set(owner.auth);
}

function stats(owner: TestOwner, query = '') {
  return request(app).get(`/dashboard/stats${query}`).set(owner.auth);
}

beforeEach(async () => {
  await resetDatabase();
  bakery = await registerOwner(app, 'owner@sweetcrumbs.test', 'Sweet Crumbs');
  rival = await registerOwner(app, 'owner@rivalbakes.test', 'Rival Bakes');
});
afterAll(disconnectDatabase);

describe('every dashboard route needs a login', () => {
  it.each([['/widgets/some-id/submissions'], ['/dashboard/stats']])('GET %s returns 401 without a token', async (path) => {
    const res = await request(app).get(path);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('MISSING_TOKEN');
  });
});

describe('GET /widgets/:id/submissions', () => {
  it('lists the submissions newest first, with location and email status but no visitor IP', async () => {
    const widgetId = await createWidget(bakery);
    await addSubmission(widgetId, { createdAt: at('2026-12-20T09:00:00Z'), email: 'older@example.com' });
    const newest = await addSubmission(widgetId, {
      createdAt: at('2026-12-21T10:00:00Z'),
      email: 'riya@example.com',
      country: 'India',
      city: 'Jaipur',
      notificationStatus: 'sent',
    });

    const res = await listSubmissions(bakery, widgetId);

    expect(res.status).toBe(200);
    expect(res.body.nextCursor).toBeNull();
    expect(res.body.submissions).toHaveLength(2);
    expect(res.body.submissions[0]).toEqual({
      id: newest,
      createdAt: '2026-12-21T10:00:00.000Z',
      data: { email: 'riya@example.com' },
      country: 'India',
      city: 'Jaipur',
      geoSource: 'ip-api.com',
      notificationStatus: 'sent',
    });
    expect(res.body.submissions[1].data.email).toBe('older@example.com');
    expect(JSON.stringify(res.body)).not.toContain('203.0.113.7');
  });

  it('shows a submission sent through the real public endpoint', async () => {
    const widgetId = await createWidget(bakery);
    await request(app).post(`/submissions/${widgetId}`).send({ data: { email: 'riya@example.com' } }).expect(201);

    const res = await listSubmissions(bakery, widgetId);

    expect(res.body.submissions).toHaveLength(1);
    expect(res.body.submissions[0]).toMatchObject({ data: { email: 'riya@example.com' }, country: null, notificationStatus: 'pending' });
  });

  it('returns an empty list for a widget with no submissions yet', async () => {
    const widgetId = await createWidget(bakery);

    const res = await listSubmissions(bakery, widgetId);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ submissions: [], nextCursor: null });
  });

  it('pages through every submission once, even when two share the same millisecond', async () => {
    const widgetId = await createWidget(bakery);
    const sameMoment = at('2026-12-21T08:00:00Z');
    for (const createdAt of [at('2026-12-21T10:00:00Z'), sameMoment, sameMoment, sameMoment, at('2026-12-20T10:00:00Z')]) {
      await addSubmission(widgetId, { createdAt });
    }
    const expectedOrder = (
      await prisma.submission.findMany({ where: { widgetId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
    ).map((s) => s.id);

    const seen: string[] = [];
    const pageSizes: number[] = [];
    let cursor: string | null = null;
    do {
      const res = await listSubmissions(bakery, widgetId, `?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      expect(res.status).toBe(200);
      pageSizes.push(res.body.submissions.length);
      seen.push(...res.body.submissions.map((s: { id: string }) => s.id));
      cursor = res.body.nextCursor;
    } while (cursor);

    expect(pageSizes).toEqual([2, 2, 1]);
    expect(seen).toEqual(expectedOrder);
  });

  it('a new submission arriving between pages does not shift the next page', async () => {
    const widgetId = await createWidget(bakery);
    for (const hour of ['07', '08', '09', '10']) await addSubmission(widgetId, { createdAt: at(`2026-12-21T${hour}:00:00Z`) });

    const first = await listSubmissions(bakery, widgetId, '?limit=2');
    await addSubmission(widgetId, { createdAt: at('2026-12-21T11:00:00Z') });
    const second = await listSubmissions(bakery, widgetId, `?limit=2&cursor=${first.body.nextCursor}`);

    expect(first.body.submissions.map((s: { createdAt: string }) => s.createdAt)).toEqual([
      '2026-12-21T10:00:00.000Z',
      '2026-12-21T09:00:00.000Z',
    ]);
    expect(second.body.submissions.map((s: { createdAt: string }) => s.createdAt)).toEqual([
      '2026-12-21T08:00:00.000Z',
      '2026-12-21T07:00:00.000Z',
    ]);
    expect(second.body.nextCursor).toBeNull();
  });

  it('returns 20 per page by default', async () => {
    const widgetId = await createWidget(bakery);
    for (let i = 0; i < 21; i++) await addSubmission(widgetId, { createdAt: new Date(NOW.getTime() - i * 60_000) });

    const res = await listSubmissions(bakery, widgetId);

    expect(res.body.submissions).toHaveLength(20);
    expect(res.body.nextCursor).toEqual(expect.any(String));
  });

  it.each([
    ['?limit=0', 'limit'],
    ['?limit=101', 'limit'],
    ['?limit=abc', 'limit'],
    ['?limit=2.5', 'limit'],
    ['?limit=5&limit=6', 'limit'],
    ['?page=2', 'page'],
  ])('returns a JSON 400 for %s', async (query, field) => {
    const widgetId = await createWidget(bakery);

    const res = await listSubmissions(bakery, widgetId, query);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details[0].field).toBe(field);
  });

  it.each(['not-a-cursor', Buffer.from('{"t":"yesterday","id":"x"}').toString('base64url')])(
    'returns 400 INVALID_CURSOR for a made-up cursor (%s)',
    async (cursor) => {
      const widgetId = await createWidget(bakery);

      const res = await listSubmissions(bakery, widgetId, `?cursor=${cursor}`);

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_CURSOR');
    },
  );

  it('returns 404 for a widget that does not exist', async () => {
    const res = await listSubmissions(bakery, '00000000-0000-4000-8000-000000000000');

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('WIDGET_NOT_FOUND');
  });
});

describe('GET /dashboard/stats', () => {
  it('a new owner gets zeros everywhere, and a full 30-day series', async () => {
    const res = await stats(bakery);

    expect(res.status).toBe(200);
    expect(res.body.period).toEqual({ days: 30, from: '2026-11-22', to: '2026-12-21', timezone: 'UTC' });
    expect(res.body.totals).toEqual({ allTime: 0, inPeriod: 0 });
    expect(res.body.perDay).toHaveLength(30);
    expect(res.body.perDay.every((d: { count: number }) => d.count === 0)).toBe(true);
    expect(res.body.perWidget).toEqual([]);
    expect(res.body.countries).toEqual([]);
    expect(res.body.emails).toEqual({ pending: 0, sent: 0, failed: 0, skipped: 0 });
  });

  it('counts totals, days, widgets, countries and email results for the chosen period', async () => {
    const newsletter = await createWidget(bakery, 'Newsletter');
    const popup = await createWidget(bakery, 'Holiday popup');
    const quiet = await createWidget(bakery, 'Quiet widget');
    // In the last 7 days (15 to 21 December):
    await addSubmission(newsletter, { createdAt: at('2026-12-21T09:00:00Z'), country: 'India', notificationStatus: 'sent' });
    await addSubmission(newsletter, { createdAt: at('2026-12-21T00:00:00Z'), country: 'India', notificationStatus: 'sent' });
    await addSubmission(newsletter, { createdAt: at('2026-12-20T23:59:59Z'), country: 'Germany', notificationStatus: 'failed' });
    await addSubmission(popup, { createdAt: at('2026-12-15T00:00:00Z'), notificationStatus: 'pending' });
    // Before the period: counted in allTime only.
    await addSubmission(popup, { createdAt: at('2026-12-14T23:59:59Z'), country: 'France', notificationStatus: 'sent' });
    await addSubmission(newsletter, { createdAt: at('2026-10-01T12:00:00Z'), country: 'France', notificationStatus: 'skipped' });

    const res = await stats(bakery, '?days=7');

    expect(res.status).toBe(200);
    expect(res.body.period).toEqual({ days: 7, from: '2026-12-15', to: '2026-12-21', timezone: 'UTC' });
    expect(res.body.totals).toEqual({ allTime: 6, inPeriod: 4 });
    expect(res.body.perDay).toEqual([
      { date: '2026-12-15', count: 1 },
      { date: '2026-12-16', count: 0 },
      { date: '2026-12-17', count: 0 },
      { date: '2026-12-18', count: 0 },
      { date: '2026-12-19', count: 0 },
      { date: '2026-12-20', count: 1 },
      { date: '2026-12-21', count: 2 },
    ]);
    expect(res.body.perWidget).toEqual([
      { widgetId: newsletter, title: 'Newsletter', isActive: true, allTime: 4, inPeriod: 3 },
      { widgetId: popup, title: 'Holiday popup', isActive: true, allTime: 2, inPeriod: 1 },
      { widgetId: quiet, title: 'Quiet widget', isActive: true, allTime: 0, inPeriod: 0 },
    ]);
    expect(res.body.countries).toEqual([
      { country: 'India', count: 2 },
      { country: 'Germany', count: 1 },
      { country: null, count: 1 },
    ]);
    expect(res.body.emails).toEqual({ pending: 1, sent: 2, failed: 1, skipped: 0 });
  });

  it.each(['?days=6', '?days=91', '?days=week', '?ownerId=someone-else'])('returns a JSON 400 for %s', async (query) => {
    const res = await stats(bakery, query);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe("tenant isolation: one owner never sees another owner's submissions", () => {
  let bakeryWidget: string;

  beforeEach(async () => {
    bakeryWidget = await createWidget(bakery, 'Sweet Crumbs list');
    await addSubmission(bakeryWidget, { email: 'secret-customer@example.com', country: 'India', notificationStatus: 'sent' });
    await addSubmission(bakeryWidget, { email: 'another-customer@example.com' });
  });

  it("listing someone else's widget's submissions returns 404, not 403", async () => {
    const res = await listSubmissions(rival, bakeryWidget);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('WIDGET_NOT_FOUND');
    expect(JSON.stringify(res.body)).not.toContain('secret-customer');
  });

  it("someone else's widget and a missing widget give the exact same answer", async () => {
    const theirs = await listSubmissions(rival, bakeryWidget);
    const missing = await listSubmissions(rival, '00000000-0000-4000-8000-000000000000');

    expect(theirs.status).toBe(missing.status);
    expect(theirs.body).toEqual(missing.body);
  });

  it("the other owner's stats never count someone else's submissions", async () => {
    const rivalWidget = await createWidget(rival, 'Rival list');
    await addSubmission(rivalWidget, { country: 'Germany' });

    const res = await stats(rival);

    expect(res.body.totals).toEqual({ allTime: 1, inPeriod: 1 });
    expect(res.body.perWidget.map((w: { widgetId: string }) => w.widgetId)).toEqual([rivalWidget]);
    expect(res.body.countries).toEqual([{ country: 'Germany', count: 1 }]);
    expect(res.body.emails).toEqual({ pending: 1, sent: 0, failed: 0, skipped: 0 });
    expect(JSON.stringify(res.body)).not.toContain(bakeryWidget);
  });

  it('a cursor from my own list never opens up another owner\'s widget', async () => {
    const mine = await listSubmissions(bakery, bakeryWidget, '?limit=1');
    expect(mine.body.nextCursor).toEqual(expect.any(String));

    const res = await listSubmissions(rival, bakeryWidget, `?limit=1&cursor=${mine.body.nextCursor}`);

    expect(res.status).toBe(404);
  });
});

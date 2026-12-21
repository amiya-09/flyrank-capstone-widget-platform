import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Express } from 'express';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import request from 'supertest';
import { disconnectDatabase, prisma, resetDatabase } from '../helpers/db';
import { registerOwner, type TestOwner } from '../helpers/owners';
import { buildTestApp } from '../helpers/testApp';

// The real thing, end to end: our API on one origin, the bakery's website on another,
// and a real (headless) Chromium loading the bakery page with the one-line snippet in it.
// API:           http://127.0.0.1:<port>
// Customer site: http://localhost:<port>   (different host and port, so a different website)

// customer-site/server.js is plain JavaScript (it runs with no build step), so it is required, not imported.
const { createCustomerSite } = require('../../customer-site/server') as {
  createCustomerSite(options: { apiBaseUrl: string }): Server;
};

jest.setTimeout(30_000);

function listen(server: Server, host: string): Promise<number> {
  return new Promise((resolve) => server.listen(0, host, () => resolve((server.address() as AddressInfo).port)));
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

interface Stack {
  app: Express;
  api: Server;
  site: Server;
  siteOrigin: string;
}

async function startStack(app: Express): Promise<Stack> {
  const api = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => api.once('listening', resolve));
  const apiPort = (api.address() as AddressInfo).port;
  const site = createCustomerSite({ apiBaseUrl: `http://127.0.0.1:${apiPort}` });
  const sitePort = await listen(site, 'localhost');
  return { app, api, site, siteOrigin: `http://localhost:${sitePort}` };
}

async function stopStack(stack: Stack): Promise<void> {
  stack.api.closeAllConnections();
  stack.site.closeAllConnections();
  await Promise.all([close(stack.api), close(stack.site)]);
}

const bakeryWidget = {
  type: 'signup_form',
  title: 'Get 10% off <b>your</b> first order!',
  description: 'One email a week, no spam.',
  buttonText: 'Subscribe',
  fields: [
    { name: 'email', label: 'Your email', kind: 'email', required: true },
    { name: 'firstName', label: 'First name', kind: 'text' },
  ],
  displayOptions: { position: 'inline', primaryColor: '#e11d48', successMessage: 'Thanks! See you at the bakery.' },
};

let browser: Browser;
let page: Page;
let stack: Stack;
let owner: TestOwner;

async function createWidget(app: Express, body: Record<string, unknown>): Promise<string> {
  const res = await request(app).post('/widgets').set(owner.auth).send(body);
  if (res.status !== 201) throw new Error(`createWidget failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.widget.id;
}

// Opens the bakery page with the widget's snippet and waits until the widget has finished
// loading (data-state is "ready" or "error"). Waits for the box to exist, not to be visible:
// a floating widget's box has no size of its own.
async function openBakery(widgetId: string, s: Stack = stack): Promise<Locator> {
  await page.goto(`${s.siteOrigin}/?widget=${widgetId}`);
  const host = page.locator(`[data-flyrank-widget="${widgetId}"]`);
  await host.and(page.locator('[data-state]')).waitFor({ state: 'attached' });
  return host;
}

beforeAll(async () => {
  browser = await chromium.launch();
  stack = await startStack(buildTestApp().app);
});

beforeEach(async () => {
  await resetDatabase();
  owner = await registerOwner(stack.app, 'owner@sweetcrumbs.test', 'Sweet Crumbs');
  page = await browser.newPage();
  // Fail fast with a clear message instead of waiting out Jest's 30 s timeout.
  page.setDefaultTimeout(5000);
});

afterEach(async () => {
  jest.restoreAllMocks();
  await page.close();
});

afterAll(async () => {
  await browser.close();
  await stopStack(stack);
  await disconnectDatabase();
});

describe('the widget on a customer website (a different origin from the API)', () => {
  it('renders the form from the one-line snippet', async () => {
    const widgetId = await createWidget(stack.app, { ...bakeryWidget, allowedOrigins: [stack.siteOrigin] });

    const host = await openBakery(widgetId);

    await expect(host.getAttribute('data-state')).resolves.toBe('ready');
    await expect(host.locator('.fr-title').textContent()).resolves.toBe('Get 10% off <b>your</b> first order!');
    await expect(host.locator('.fr-description').textContent()).resolves.toBe('One email a week, no spam.');
    await expect(host.getByLabel('Your email *').isVisible()).resolves.toBe(true);
    await expect(host.getByLabel('First name').isVisible()).resolves.toBe(true);
    await expect(host.getByRole('button', { name: 'Subscribe' }).isVisible()).resolves.toBe(true);
    // Owner text is text: the <b> in the title never became an element.
    await expect(host.locator('.fr-title b').count()).resolves.toBe(0);
    // The bakery's CSS hides every input and button on its page; inside the shadow DOM they still show.
    await expect(page.locator('body > input, body > button').count()).resolves.toBe(0);
    // The honeypot is in the form but off-screen.
    const trap = await host.locator('input[name="_hp"]').boundingBox();
    expect(trap?.x).toBeLessThan(-1000);
  });

  it('a visitor signs up: thank-you message, and one row stored for the right widget', async () => {
    const widgetId = await createWidget(stack.app, bakeryWidget);
    const host = await openBakery(widgetId);

    await host.getByLabel('Your email *').fill('riya@example.com');
    await host.getByLabel('First name').fill('Riya');
    await host.getByRole('button', { name: 'Subscribe' }).click();

    await expect(host.locator('.fr-success').textContent({ timeout: 5000 })).resolves.toBe('Thanks! See you at the bakery.');
    await expect(host.locator('form').isHidden()).resolves.toBe(true);
    const rows = await prisma.submission.findMany({ include: { widget: true } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      widgetId,
      data: { email: 'riya@example.com', firstName: 'Riya' },
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
    expect(rows[0]?.widget.ownerId).toBe(owner.id);
  });

  it('a dropped connection is retried with the same Idempotency-Key and stored once', async () => {
    const widgetId = await createWidget(stack.app, bakeryWidget);
    const host = await openBakery(widgetId);
    const keys: string[] = [];
    let dropNext = true;
    await page.route('**/submissions/**', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      keys.push(route.request().headers()['idempotency-key'] ?? '');
      if (dropNext) {
        dropNext = false;
        // Let the request reach the server and be stored, then lose the answer on the way back.
        await route.fetch();
        return route.abort('connectionreset');
      }
      return route.continue();
    });

    await host.getByLabel('Your email *').fill('riya@example.com');
    await host.getByRole('button', { name: 'Subscribe' }).click();
    await host.locator('.fr-status[data-kind="error"]').waitFor();
    await expect(host.locator('.fr-status').textContent()).resolves.toBe("Couldn't connect. Check your connection and try again.");
    await expect(prisma.submission.count()).resolves.toBe(1);

    await host.getByRole('button', { name: 'Subscribe' }).click();

    await host.locator('.fr-success').waitFor();
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    await expect(prisma.submission.count()).resolves.toBe(1);
  });

  it('shows the server\'s error under the field and stores nothing for bad input', async () => {
    const widgetId = await createWidget(stack.app, bakeryWidget);
    const host = await openBakery(widgetId);

    // The browser accepts "riya@example" as an email; our server doesn't (no domain ending).
    await host.getByLabel('Your email *').fill('riya@example');
    await host.getByRole('button', { name: 'Subscribe' }).click();

    const error = host.locator('.fr-error:not([hidden])');
    await error.waitFor();
    await expect(error.textContent()).resolves.toBe('Must be a valid email address');
    await expect(host.getByLabel('Your email *').getAttribute('aria-invalid')).resolves.toBe('true');
    await expect(host.locator('.fr-status').textContent()).resolves.toBe('Please fix the highlighted fields.');
    await expect(prisma.submission.count()).resolves.toBe(0);
  });

  it('a bot that fills the hidden honeypot sees a normal thank-you, but nothing is stored', async () => {
    const widgetId = await createWidget(stack.app, bakeryWidget);
    const host = await openBakery(widgetId);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    await host.getByLabel('Your email *').fill('bot@spam.example.com');
    await host.locator('input[name="_hp"]').fill('https://cheap-pills.example', { force: true });
    await host.getByRole('button', { name: 'Subscribe' }).click();

    await expect(host.locator('.fr-success').textContent({ timeout: 5000 })).resolves.toBe('Thanks! See you at the bakery.');
    await expect(prisma.submission.count()).resolves.toBe(0);
    expect(warn).toHaveBeenCalledWith(`[spam] honeypot triggered widget=${widgetId}`);
  });

  it('does not appear on a website the owner did not allow', async () => {
    const widgetId = await createWidget(stack.app, { ...bakeryWidget, allowedOrigins: ['https://sweetcrumbs.com'] });
    const warnings: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'warning') warnings.push(message.text());
    });

    const host = await openBakery(widgetId);

    await expect(host.getAttribute('data-state')).resolves.toBe('error');
    await expect(host.locator('.fr-card').count()).resolves.toBe(0);
    expect(warnings.some((w) => w.startsWith(`[FlyRank widget] could not load widget ${widgetId}`))).toBe(true);
  });
});

describe('when the visitor sends too fast', () => {
  let limited: Stack;

  beforeAll(async () => {
    limited = await startStack(buildTestApp({ rateLimits: { perIpPerMinute: 2, perWidgetPerMinute: 1000 } }).app);
  });
  afterAll(async () => {
    await stopStack(limited);
  });

  it('the third send in a minute shows "please wait", and the visitor can read it across origins', async () => {
    owner = await registerOwner(limited.app, 'owner2@sweetcrumbs.test', 'Sweet Crumbs');
    const widgetId = await createWidget(limited.app, bakeryWidget);
    const host = await openBakery(widgetId, limited);
    const email = host.getByLabel('Your email *');
    const button = host.getByRole('button', { name: 'Subscribe' });
    const status = host.locator('.fr-status');

    // Two bad sends use up the limit (every send counts, not just good ones).
    for (const attempt of ['riya@example', 'riya@example2']) {
      await email.fill(attempt);
      await button.click();
      await host.locator('.fr-status[data-kind="error"]').waitFor();
    }
    await email.fill('riya@example.com');
    await button.click();
    await host.locator('.fr-status', { hasText: 'Too many' }).waitFor();

    await expect(status.textContent()).resolves.toBe('Too many tries. Please wait a minute and try again.');
    await expect(prisma.submission.count()).resolves.toBe(0);
  });
});

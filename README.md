# Embeddable Widget & Lead-Capture Platform

A backend that lets a business create a widget (a signup form, a call-to-action, a popover), hands them one line of `<script>` to paste on their website, and safely catches everything visitors send back: validated, rate-limited, spam-filtered, enriched with location data, stored, and shown in an owner dashboard API.

FlyRank backend track capstone. Built with Node.js, TypeScript, Express 5, PostgreSQL and Prisma.

> **Status:** work in progress. Done so far: the skeleton (health check, error handling, Docker setup), owner sign-up and login, widget management with embed snippets, the public submission endpoint (CORS, validation, duplicate-send protection), abuse protection (rate limits and a honeypot), geo enrichment with a fallback provider, the confirmation email as a background job with retries, widget delivery (a cached public config and a versioned `widget.js`), a demo customer website with a real-browser test, and the owner dashboard (paged submissions and stats). Features are being added piece by piece; see [EVIDENCE.md](EVIDENCE.md) for what is done and proven.

## Architecture (planned)

Three actors, three separate request paths:

```
Widget Owner (logged in)
      └─► Admin API ─► widgets (tenant-isolated) ─► embed snippet
      └─► Dashboard API ◄── submissions + stats

Customer Website (any origin)
      └─ <script src=".../widget.js?id=123">          loader · cached 5 min
             ├─► GET /widget/<version>/widget.js      the widget · cached 1 year (new code = new URL)
             └─► GET /widgets/:id/config              public · cached 60 s + ETag · CORS
                    └─► render the form in a shadow DOM

Website Visitor
      └─► POST /submissions/:widgetId   (public · CORS)
             ├─► validation              bad payload → 4xx, never 500
             ├─► rate limit + honeypot   flood → 429, service stays up
             ├─► geo: provider A ─► provider B ─► store anyway
             ├─► store submission
             └─► email job (its failure never blocks the submission)
```

## Run it

Needs Docker.

```bash
cp .env.example .env          # then set your own JWT_SECRET and password
docker compose up --build
curl http://localhost:3000/health
# {"status":"ok","database":"up"}
```

Compose also starts a demo customer website, **Sweet Crumbs Bakery**, on <http://localhost:4000>. It is a different origin from the API, like a real customer's site. Create a widget, then open `http://localhost:4000/?widget=<widget id>` to see it embedded with its one-line snippet. Without Docker, run `npm run customer-site` (it uses `CUSTOMER_SITE_PORT` and `API_BASE_URL` from `.env.example`).

## Local development

Needs Node.js 22 and Docker (for Postgres).

```bash
cp .env.example .env          # then edit the placeholder password
npm install
docker compose up -d db       # start only Postgres
npm run db:migrate            # apply the migrations
npm run dev                   # API on http://localhost:3000, restarts on change
```

## Tests

Three groups of tests, all run by `npm test`:

- **unit**: no database, no network.
- **integration**: the real app against a real Postgres test database (`TEST_DATABASE_URL` in `.env`, name ending in `_test`). It is created, migrated and wiped on every run, so your dev data is never touched.
- **browser**: the API and the demo customer website on two different origins, and a real headless Chromium (Playwright) loading the bakery page. It checks that the widget renders, signs a visitor up, shows field errors and the rate-limit message, drops honeypot spam, survives a dropped connection without a duplicate, and doesn't appear on a website the owner didn't allow. It needs Chromium once: `npx playwright install chromium` (about 150 MB).

Geo providers are always fakes in tests, so nothing calls the internet.

```bash
docker compose up -d db          # Postgres for the tests
npx playwright install chromium  # once, for the browser tests
npm test                         # unit + integration + browser
npx jest --selectProjects unit   # only the tests that need nothing
npm run typecheck                # strict TypeScript check (src, tests and the widget)
```

## API

Errors always look like `{"error":{"code":"...","message":"..."}}`. Validation errors add `details: [{field, message}]`.

### Owner accounts

| Method | Path | Auth | What it does |
|---|---|---|---|
| POST | `/auth/register` | none | Body `{email, password, companyName}`. Returns 201 `{token, tokenType, expiresIn, owner}`. 400 bad input, 409 email taken. |
| POST | `/auth/login` | none | Body `{email, password}`. Returns 200 with the same shape. 401 `INVALID_CREDENTIALS` for a wrong email or password (same answer for both). |
| GET | `/auth/me` | Bearer token | Returns `{owner}`. 401 `MISSING_TOKEN`, `INVALID_TOKEN` or `TOKEN_EXPIRED`. |

Send the token as `Authorization: Bearer <token>`. Tokens last 1 hour (`JWT_EXPIRES_IN_SECONDS`).

### Widgets (owner only)

All routes need `Authorization: Bearer <token>` (401 without it). An owner only ever sees their own widgets: someone else's widget answers **404**, exactly like a widget that doesn't exist.

| Method | Path | What it does |
|---|---|---|
| POST | `/widgets` | Create a widget. Returns 201 `{widget}` including `embed.snippet`. |
| GET | `/widgets` | List my widgets, newest first: `{widgets: [...]}`. |
| GET | `/widgets/:id` | One of my widgets. 404 `WIDGET_NOT_FOUND` otherwise. |
| PATCH | `/widgets/:id` | Change only the fields sent. `displayOptions` is merged. |
| DELETE | `/widgets/:id` | 204. Also deletes the widget's submissions. |
| GET | `/widgets/:id/embed` | `{scriptUrl, snippet}`: the one line to paste on a website. |

Widget body:

```json
{
  "type": "signup_form",
  "title": "Get 10% off your first order!",
  "description": "Join the Sweet Crumbs list.",
  "buttonText": "Subscribe",
  "fields": [
    { "name": "email", "label": "Your email", "kind": "email", "required": true, "maxLength": 255 }
  ],
  "displayOptions": { "position": "bottom-right", "primaryColor": "#2563eb", "successMessage": "Thanks!" },
  "isActive": true,
  "allowedOrigins": ["https://sweetcrumbs.com"]
}
```

- `type`: `signup_form`, `cta` or `popover`. A `signup_form` needs at least one `email` field.
- `fields`: 1 to 10, unique names (letters, numbers, `_`, starting with a letter), `kind` is `email`, `text`, `textarea` or `tel`, `maxLength` up to 1000 (default 255).
- `displayOptions` (optional): `position` is `inline`, `bottom-right`, `bottom-left` or `center`; `primaryColor` is a hex colour; `successMessage` up to 200 characters.
- `allowedOrigins` (optional): up to 20 websites allowed to send this widget's form, written as an origin (`https://sweetcrumbs.com`, no path). Stored in a normal form (lowercase, no trailing slash). Empty (the default) means any website.
- Unknown fields (for example `ownerId`) are refused with 400.

### Dashboard (owner only)

Both routes need `Authorization: Bearer <token>`. Every query filters by the owner id from the token, so an owner only ever sees their own submissions and numbers. Someone else's widget answers **404**, exactly like a widget that doesn't exist. Unknown query parameters (for example `?ownerId=`) are refused with 400.

| Method | Path | What it does |
|---|---|---|
| GET | `/widgets/:id/submissions?limit=20&cursor=...` | One widget's submissions, newest first. `limit` is 1 to 100 (default 20). Returns `{submissions: [{id, createdAt, data, country, city, geoSource, notificationStatus}], nextCursor}`. Pass `nextCursor` back as `cursor` for the next page; `null` means the last page. The visitor IP is never shown. |
| GET | `/dashboard/stats?days=30` | Numbers across all my widgets for the last `days` days (7 to 90, default 30), counted in whole UTC days including today. Returns `period {days, from, to, timezone}`, `totals {allTime, inPeriod}`, `perDay` (every day, 0 when empty), `perWidget` (every widget, also those with no submissions), `countries` (top 10, `country: null` means no location) and `emails {pending, sent, failed, skipped}`. |

**Why a cursor and not page numbers.** The cursor is the time and id of the last submission on the page. The next page is "older than that one", so signups arriving while the owner pages through never push a row onto the next page (shown twice) or past it (missed). The id breaks ties between submissions from the same millisecond. The query uses the `(widgetId, createdAt)` index, so a page costs the same however deep it is.

Errors: 400 `VALIDATION_ERROR` for a bad `limit` or `days`, 400 `INVALID_CURSOR` for a cursor that didn't come from us, 404 `WIDGET_NOT_FOUND`.

### Widget delivery (public, loaded by customer websites)

No login. These are what a website downloads when it shows a widget.

| Method | Path | What it does |
|---|---|---|
| GET | `/widget.js?id=<widgetId>` | The loader the embed snippet points at. A few lines of JavaScript that add an empty box after the snippet and load the current versioned widget (once per page, however many widgets). `Cache-Control: public, max-age=300`. |
| GET | `/widget/<version>/widget.js` | The widget itself. `<version>` is the first 12 hex characters of the SHA-256 of the code, so new code always gets a new URL. `Cache-Control: public, max-age=31536000, immutable`. An older version answers 302 to the current one (not cached), so a page holding a loader from before a release still works. Anything that isn't a version is a 404. |
| GET | `/widgets/:widgetId/config` | What the widget draws: `{widget: {id, type, title, description, buttonText, fields, displayOptions}, submitPath}`. No owner data. `Cache-Control: public, max-age=60, stale-while-revalidate=300` and an `ETag`; sending it back in `If-None-Match` gets a 304 with no body. 404 `WIDGET_NOT_FOUND` if unknown or switched off, 403 `ORIGIN_NOT_ALLOWED` for websites not on `allowedOrigins`. |

Both scripts are served with `X-Content-Type-Options: nosniff` and `Cross-Origin-Resource-Policy: cross-origin`, and also get an `ETag`.

**How a release reaches every website.** The snippet never changes. When `widget/widget.js` changes, the server works out the new version at startup, and the loader points to the new URL. Browsers keep the loader for at most 5 minutes, so within 5 minutes every website loads the new widget. The old file stays cached in browsers, but nothing asks for it any more.

**What the widget does on the page** (`widget/widget.js`, plain JavaScript with no build step, checked by `npm run typecheck` against the browser's DOM types):

- Draws the form inside a shadow DOM, so the website's CSS can't change it and its CSS can't leak out.
- Sets every piece of owner text with `textContent`, so a title like `<b>Hi</b>` shows those characters and never becomes HTML.
- `inline` widgets appear where the snippet is; `bottom-right`, `bottom-left` and `center` float above the page and have a close button.
- Adds the hidden honeypot field `_hp` (off-screen, skipped by the keyboard and screen readers, autofill off).
- Sends an `Idempotency-Key` with each send. The key belongs to one exact set of answers: pressing the button again with the same answers (after a timeout or dropped connection) reuses it, so the signup is stored once.
- Shows the success message on 201, the error under each field on 400, "Too many tries, please wait a minute" on 429, and "Couldn't connect" when there is no answer (15 s timeout).
- Never throws into the host page: if the config can't be loaded, it logs one console warning and draws nothing.

### Submissions (public, called by the widget on a customer's website)

No login. Open to the whole internet, protected by the checks below.

| Method | Path | What it does |
|---|---|---|
| OPTIONS | `/submissions/:widgetId` | CORS preflight. 204 with `Access-Control-Allow-Origin` (the caller's origin echoed back), `-Methods: POST`, `-Headers: Content-Type,Idempotency-Key`, `-Max-Age: 600`. 403 `ORIGIN_NOT_ALLOWED` if the website isn't on the widget's `allowedOrigins`. |
| POST | `/submissions/:widgetId` | Body `{"data": {"email": "visitor@example.com", ...}}` with the widget's own field names. Returns 201 `{submission: {id, createdAt}}`. |

Checks, in order:

1. At most 10 submissions per minute from one visitor IP (`RATE_LIMIT_PER_IP_PER_MINUTE`), otherwise 429 `RATE_LIMITED` with `Retry-After`. This runs before any database work. Preflights don't count.
2. Widget exists and is switched on, otherwise 404 `WIDGET_NOT_FOUND`.
3. The `Origin` header is on the widget's `allowedOrigins` (or the list is empty), otherwise 403 `ORIGIN_NOT_ALLOWED`. Requests without an `Origin` header (not a browser) are allowed; rate limits and spam checks deal with those.
4. At most 100 submissions per minute to one widget from everyone together (`RATE_LIMIT_PER_WIDGET_PER_MINUTE`), otherwise 429 `RATE_LIMITED`.
5. Body is `application/json` (415 otherwise), valid JSON (400 `MALFORMED_JSON`) and at most 10 KB (413 `PAYLOAD_TOO_LARGE`).
6. Honeypot: the widget's form has a hidden field `_hp` that real visitors never see. If it arrives filled in, the answer is a normal-looking 201 but nothing is stored, and the server logs `[spam] honeypot triggered widget=<id>` (no visitor data). An empty `_hp` is removed before validation.
7. `data` matches this widget's fields: required fields present, emails look like emails, phone numbers look like phone numbers, nothing over `maxLength`, no unknown fields. Otherwise 400 `VALIDATION_ERROR` with `details`.
8. Optional `Idempotency-Key` header (8 to 100 characters of letters, numbers, `-_:.`). Sending the same key and data again returns the first submission with `Idempotent-Replayed: true` and stores nothing new. The same key with different data gives 422 `IDEMPOTENCY_KEY_REUSED`. A badly formed key gives 400 `INVALID_IDEMPOTENCY_KEY`.
9. Geo lookup: country and city from the visitor IP, from ip-api.com, or ipapi.co if that fails, or neither (saved with `country`, `city` and `geoSource` null). Never blocks the save. Repeats, honeypot hits and invalid sends never cost a lookup.
10. Store the submission together with its confirmation-email job (one transaction). The visitor gets the 201 now; the email is sent later by the background worker.

The visitor's IP is stored with the submission and is what the per-IP limit counts. By default `X-Forwarded-For` is ignored, so it can't be faked; set `TRUST_PROXY=1` only when the API runs behind one real proxy.

**Geo enrichment.** Provider A is ip-api.com, provider B is ipapi.co. Each gets `GEO_TIMEOUT_MS` (1.5 s) to answer; down, slow, an error answer or "over the limit" all count as a failure, and the next provider is tried. A provider that failed is skipped for `GEO_COOLDOWN_MS` (30 s). If none answers, the submission is saved without a location: a geo problem never loses a signup. Private and local IPs (`127.0.0.1`, `192.168.x.x`, `10.x`, `::1`, ...) are never sent to a provider. Each failure logs one line without the visitor IP, for example `geo: ip-api.com failed (timeout), trying ipapi.co`.

**Confirmation email (background job).** Each saved submission has a row in the `Job` table. A worker inside the API checks for due jobs every `JOB_POLL_INTERVAL_MS` (2 s), claiming them with `FOR UPDATE SKIP LOCKED` so two workers never take the same job. It sends a thank-you email to the address in the form's first email field. If sending fails, the job is retried after 10 s, then 60 s; after 3 failed tries it is marked failed. The submission is never touched by any of this: only its `notificationStatus` changes (`pending`, `sent`, `failed`, or `skipped` when the form has no email field). With `EMAIL_MODE=console` (the default, $0) the email is a log line with the address masked, like `email: sent to v***@example.com subject="..." key=confirmation-email-<job id>`; `EMAIL_MODE=fail` makes every send fail, to demo the retries.

Rate limit answers carry `RateLimit` and `RateLimit-Policy` headers, and the 429 carries CORS headers so the widget can read it and show a message.

### System

| Method | Path | What it does |
|---|---|---|
| GET | `/health` | 200 `{"status":"ok","database":"up"}`, or 503 if the database is down. |

## Known limitations

- **Rate limit counters live in memory.** They reset when the API restarts, and two API servers would each keep their own count. That's fine for one server; with several, the limiter would use a shared store such as Redis.
- **Geo lookups happen before the save.** The worst case adds about 3 seconds (both providers timing out once); after that the cool-down skips them. Moving the lookup to a background job would keep the reply instant, at the cost of rows briefly having no location.
- **ip-api.com's free tier is plain HTTP and 45 lookups a minute; ipapi.co's free tier has a daily cap.** Fine for a demo, not for real traffic. A paid plan or a local GeoIP database would replace them behind the same `GeoProvider` interface.
- **Email is at least once on our side.** If the API crashes after sending an email but before marking the job done, the job is picked up again after 5 minutes. Our database can't know whether that email went out, so it is sent again. To stop the visitor getting it twice, every try of the same email carries the same `idempotencyKey` (`confirmation-email-<job id>`). A provider that supports idempotency keys, such as [Resend](https://resend.com/docs/api-reference/emails/send-email) (24-hour window, longer than our ~6 minutes of retries), drops the repeat. The console sender only prints the key, so with it the duplicate is still possible.
- **The worker runs inside the API process, and email is only a log line.** A separate worker process and a real provider (SMTP, Mailpit) would plug in behind the same `EmailSender` interface.
- **Owner changes reach visitors within about a minute, not instantly.** The config is cached for 60 seconds, and browsers may show the old copy for up to 5 more minutes while they fetch a new one in the background. That includes switching a widget off: it can still be drawn for a few minutes, but its submissions are refused right away (404), because the submission endpoint never uses the cache.
- **Dashboard stats are computed on every request.** They are five small SQL queries over the owner's rows, fine for thousands of submissions. At millions, I would keep daily totals in a summary table updated as submissions arrive.
- **The config and the scripts have no rate limit of their own.** They are cheap (one lookup by primary key, or a file kept in memory) and their cache headers are made for a CDN, which is where they would sit in production. The submission endpoint, which writes to the database, is rate-limited.
- **The honeypot only stops simple bots.** A bot that renders the page like a browser can leave the hidden field empty. Rate limits still cap it; a stronger option would be a signed, time-stamped form token.

## Project layout

```
src/
  app.ts              builds the Express app (no server), used by tests
  server.ts           starts the server
  config/env.ts       reads and checks environment variables
  lib/                shared helpers (Prisma client, HttpError)
  middleware/         auth check, body validation, 404 and error handlers
  repositories/       the only code that talks to the database
  services/           business rules (e.g. auth.service.ts)
  validation/         Zod schemas for request bodies
  jobs/               the background job worker (claims due jobs, retries with backoff)
  email/              EmailSender interface and the console sender
  geo/                GeoProvider interface, the two providers and the fallback chain
  delivery/           reads widget/widget.js, works out its version, builds the loader
  routes/
    health.routes.ts  GET /health
    admin/            owner routes (auth.routes.ts; login check applied here)
    public/           open-internet routes only (widget scripts, config, submissions; CORS + rate limits applied here)
widget/widget.js      the browser widget served to customer websites (plain JavaScript, no build step)
customer-site/        demo customer website (Sweet Crumbs Bakery) on a second origin, no dependencies
prisma/               schema and migrations
tests/
  unit/               no database needed
  integration/        real Postgres test database
  browser/            real headless Chromium on the customer website (Playwright)
  setup/, helpers/    test database setup and shared helpers
```

## License

MIT

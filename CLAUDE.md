# CLAUDE.md

Guidance for AI coding assistants working in this repository.

## What this is

FlyRank backend capstone: an **embeddable widget & lead-capture platform**. A widget owner (tenant) creates a widget through an authenticated API, gets a one-line `<script>` snippet, and pastes it on a website we don't control. Visitors submit the widget's form back to our public API, where each submission is validated, rate-limited, spam-checked, geo-enriched (with a provider fallback chain), stored, and shown to the owner in a dashboard API.

The brief's Definition of Done (§ 6) and acceptance probes (§ 12) are the contract. Correctness and resilience beat feature count.

## How we work (owner: Amiya Singh)

For every piece of the build:

1. **Explain first.** Before writing code, explain the piece in plain, simple language and wait for Amiya's go-ahead.
2. **Build and test.** Run the tests and show the real output. Never claim something passes without running it.
3. **Suggest a commit message** before updating Notion.
4. **Update Notion** (project "Embeddable Widget & Lead-Capture Platform"): phase page, Decision Log, Implementation Log, Problems & Solutions (symptom, root cause, fix, lesson; tick Hardest for good interview stories), How It Works, API Documentation, Design & Strategy Patterns, Interview Prep. Plain, simple, in order.
5. **Mark EVIDENCE.md** with a real proof (test name + output, curl transcript, or log line) for each Definition-of-Done box as each piece merges.

Credit and git rules:

- Commits and PRs credit **Amiya Singh only**. Do not mention Aniket, Claude or Claude Code in commit messages or PR descriptions.
- Small, meaningful commits (`Add honeypot check to submission endpoint`, not `update stuff`).
- PRs are merged with **Squash and merge**. Keep `main` always runnable. Never force-push over history.
- Docs written in Amiya's voice (BUILDLOG.md, design notes) use plain, human, first-person language.

## Stack

- Node.js 22 + TypeScript (strict) + Express 5
- PostgreSQL via Docker, Prisma 5 (schema changes always as migrations in `prisma/migrations/`)
- Zod for validation, bcrypt + JWT for owner auth, `cors`, `express-rate-limit`
- Jest + ts-jest for tests
- Geo providers: ip-api.com (A), ipapi.co (B). Real APIs for manual dev only; tests use mocks.
- Email side effect: console log or Mailpit. No paid services, ever ($0, no credit card).

## Architecture rules

Three request paths, one per actor. Keep them separate:

- **Owner (authenticated):** auth, widget CRUD, embed snippet, dashboard.
- **Customer website (public, cached):** `widget.js` bundle and widget config.
- **Visitor (public, CORS, protected):** `POST /submissions`.

Layers: `routes` (HTTP only) → `services` (business logic) → `repositories` (Prisma queries). External systems (geo providers, email/webhook) sit behind small interfaces so they can be swapped or mocked without touching business logic.

Admin and public routes live in **separate folders** (`src/routes/admin/`, `src/routes/public/`). Auth middleware is applied to the admin side only; CORS and rate limiting to the public side only. Never put an authenticated and a public endpoint in the same file.

## Non-negotiable behaviours

- **Tenant isolation:** the owner id comes from the verified JWT only, never from the body or query. Every repository method that reads owner data takes `ownerId` as a required argument and filters by it. Someone else's widget or submission returns **404, not 403**.
- **Validate at the boundary:** bad input returns a clean JSON 4xx (400 malformed, 413 oversized, 401 no auth, 404 not found, 429 rate limited). Never a 500 for client mistakes.
- **Honeypot:** a filled honeypot field is dropped silently (respond as if it succeeded, don't store, don't explain why).
- **Degrade, never fail:** if every geo provider is down, the submission is still stored (country/city null). If the email/webhook fails, the submission still succeeds. Non-critical failures never break the main path.
- **Secrets:** only in `.env` (git-ignored); every variable listed in `.env.example` with a safe placeholder. Never log secrets, tokens or password hashes.
- Use strict null handling: `country` and `city` are nullable on purpose.

## Testing rules

- Tests must be deterministic: mock geo providers (one that answers, one that can be toggled "down"). No real network calls in tests.
- Required test coverage (brief § 6): CORS preflight, invalid payload, oversized payload, rate limiting, spam control, provider fallback, successful widget rendering. Plus auth rejection and tenant isolation.
- After a failure, re-run only the failing tests while fixing.

## Submission pack (required at the end)

`README.md` (architecture diagram, run + seed steps, API docs, honest limitations), `capstone.yaml` (run, seed, test, base_url, endpoints), `EVIDENCE.md`, `BUILDLOG.md`, `.env.example`, plus an MIT `LICENSE`.

`DEMO.md` is the 6-minute demo and the six acceptance probes. The demo switches (`GEO_PROVIDERS_DOWN`, `GEO_DEMO_PUBLIC_IP`, `EMAIL_MODE=fail`) are environment variables, empty by default; never add a live endpoint for them.

## Commands

```bash
docker compose up --build   # whole system: Postgres + API on :3000
docker compose up -d db     # only Postgres, for local development
npm run dev                 # API with auto-restart (needs .env, see .env.example)
npm test                    # Jest: unit + integration (needs Postgres and TEST_DATABASE_URL)
npx jest --selectProjects unit   # only the tests that need no database
npx jest --selectProjects browser  # real Chromium on the demo customer site (npx playwright install chromium once)
npm run customer-site       # demo customer website on :4000 (open /?widget=<id>)
npm run seed                # demo owner (demo@sweetcrumbs.test), 2 widgets, 12 submissions; safe to re-run
npm run typecheck           # strict TypeScript check (src + tests)
npm run build               # compile to dist/
npm run db:migrate          # apply migrations (prisma migrate deploy)
npm run db:migrate:dev      # create a new migration after a schema change
```

`createApp()` in `src/app.ts` builds the app without listening; tests use it with supertest. Integration tests use `tests/helpers/testApp.ts` (real app on the test database) and call `resetDatabase()` before each test. The test database name must end in `_test`.

Public routes are mounted before the global JSON parser: they run the widget lookup, origin check and CORS first (so even error answers carry CORS headers), then read the body themselves. Public code looks widgets up through `PublicWidgetRepository` (active widgets only, no owner data); admin code always uses the owner-scoped `WidgetRepository`.

Auth: routes that need a login put `requireAuth(auth)` in front and read the owner with `getOwnerId(req)`. API errors use the shape `{ "error": { "code": "...", "message": "..." } }`.

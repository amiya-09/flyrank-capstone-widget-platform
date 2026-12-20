# Embeddable Widget & Lead-Capture Platform

A backend that lets a business create a widget (a signup form, a call-to-action, a popover), hands them one line of `<script>` to paste on their website, and safely catches everything visitors send back: validated, rate-limited, spam-filtered, enriched with location data, stored, and shown in an owner dashboard API.

FlyRank backend track capstone. Built with Node.js, TypeScript, Express 5, PostgreSQL and Prisma.

> **Status:** work in progress. Done so far: the skeleton (health check, error handling, Docker setup), owner sign-up and login, and widget management with embed snippets. Features are being added piece by piece; see [EVIDENCE.md](EVIDENCE.md) for what is done and proven.

## Architecture (planned)

Three actors, three separate request paths:

```
Widget Owner (logged in)
      └─► Admin API ─► widgets (tenant-isolated) ─► embed snippet
      └─► Dashboard API ◄── submissions + stats

Customer Website (any origin)
      └─ <script src=".../widget.js?id=123">
             └─► GET /widgets/:id/config   (public · cached · CORS)
                    └─► render widget

Website Visitor
      └─► POST /submissions   (public · CORS)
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

The integration tests need Postgres and their own database (`TEST_DATABASE_URL` in `.env`, name ending in `_test`). They create it, migrate it and wipe it on every run, so they never touch your dev data.

```bash
docker compose up -d db   # Postgres for the tests
npm test                  # unit + integration tests
npm run typecheck         # strict TypeScript check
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
  "isActive": true
}
```

- `type`: `signup_form`, `cta` or `popover`. A `signup_form` needs at least one `email` field.
- `fields`: 1 to 10, unique names (letters, numbers, `_`, starting with a letter), `kind` is `email`, `text`, `textarea` or `tel`, `maxLength` up to 1000 (default 255).
- `displayOptions` (optional): `position` is `inline`, `bottom-right`, `bottom-left` or `center`; `primaryColor` is a hex colour; `successMessage` up to 200 characters.
- Unknown fields (for example `ownerId`) are refused with 400.

### System

| Method | Path | What it does |
|---|---|---|
| GET | `/health` | 200 `{"status":"ok","database":"up"}`, or 503 if the database is down. |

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
  routes/
    health.routes.ts  GET /health
    admin/            owner routes (auth.routes.ts; login check applied here)
    public/           open-internet routes only (CORS + rate limits applied here)
prisma/               schema and migrations
tests/
  unit/               no database needed
  integration/        real Postgres test database
  setup/, helpers/    test database setup and shared helpers
```

## License

MIT

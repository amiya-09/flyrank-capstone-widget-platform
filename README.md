# Embeddable Widget & Lead-Capture Platform

A backend that lets a business create a widget (a signup form, a call-to-action, a popover), hands them one line of `<script>` to paste on their website, and safely catches everything visitors send back: validated, rate-limited, spam-filtered, enriched with location data, stored, and shown in an owner dashboard API.

FlyRank backend track capstone. Built with Node.js, TypeScript, Express 5, PostgreSQL and Prisma.

> **Status:** work in progress. The skeleton is in place (health check, error handling, Docker setup). Features are being added piece by piece; see [EVIDENCE.md](EVIDENCE.md) for what is done and proven.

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

```bash
npm test          # Jest
npm run typecheck # strict TypeScript check
```

## Project layout

```
src/
  app.ts              builds the Express app (no server), used by tests
  server.ts           starts the server
  config/env.ts       reads and checks environment variables
  lib/                shared helpers (Prisma client, HttpError)
  middleware/         404 and error handlers
  routes/
    health.routes.ts  GET /health
    admin/            logged-in owner routes only (auth applied here)
    public/           open-internet routes only (CORS + rate limits applied here)
prisma/               schema and migrations
tests/                Jest tests
```

## License

MIT

# Build log

This is my honest log of how I built this project: what I decided, where AI helped, where it got things wrong, and what I changed.

## How I use AI on this project

I work out the design myself first, in my Notion notes: who the actors are, the three tables, the two trust zones (admin and public), and why they live in separate folders. Then I use an AI coding assistant to help write the code, one piece at a time. Before each piece it explains what it is going to build in plain language, and I only say go once I understand it. After each piece I run the tests myself and read the output.

## Piece 0: Finishing the skeleton

**What I had:** my first scaffold commit had `package.json` with the libraries, a `.gitignore`, and the Prisma schema with its first migration.

**What was missing:** no `tsconfig.json`, no npm scripts (the `test` script was still npm's placeholder), no Docker setup, no `.env.example`, no license, and no `src/` code at all. My commit message said "folder structure", but I had only made empty folders, and git doesn't save empty folders, so they never reached GitHub. I only noticed when the repo was checked from a fresh clone.

**What I added, with AI help:**

- A strict `tsconfig.json`. I chose strict mode on purpose (my Notion Phase 3 notes): `country` and `city` are nullable because geo providers can fail, and strict null checks make the compiler force me to handle that.
- `src/routes/admin/` and `src/routes/public/` as separate folders from day one, so an authenticated endpoint and a public one can never end up in the same file.
- `createApp()` in `app.ts`, separate from `server.ts`, so tests can call the app without starting a real server.
- A `/health` route that also checks the database and answers 503 if it is down, instead of crashing.
- One error handler at the end that turns bad JSON into a 400, a too-big body into a 413, and anything unexpected into a plain 500 without leaking details.
- `docker-compose.yml` with Postgres and the API, so `docker compose up --build` starts everything.

**A bug found while testing the Docker setup:** stopping the API container took a full 10 seconds and my "SIGTERM received, shutting down" message never printed. The container's start command was `sh -c "migrate && node ..."`, so the shell was the main process and Docker's stop signal went to the shell, which doesn't pass it on to node. Docker waited 10 seconds and then killed everything. Adding `exec` before `node` makes node replace the shell, so it gets the signal itself. After the fix the container stopped in about 0.2 seconds and printed the shutdown message.

**Something I caught:** `npm audit` reported a high-severity issue in `body-parser` (the library Express uses to read JSON bodies), which is exactly the part that faces the open internet. `npm audit fix` updated it to a safe version without breaking anything. The remaining warnings are only in test tools, not in the running app.

## Piece 1: Owner sign-up and login

**What I built:** `POST /auth/register`, `POST /auth/login` and `GET /auth/me`, plus the `requireAuth` check that every owner-only route will sit behind. Passwords are hashed with bcrypt (12 rounds) and login hands back a signed token (JWT) that lasts an hour.

**Decisions I made:**

- **The owner id only ever comes from the token.** `requireAuth` verifies the token and puts the id on the request. Later code reads it with `getOwnerId(req)`, never from the body or URL. This is what tenant isolation in piece 2 will stand on.
- **Same answer for a wrong email and a wrong password.** Otherwise the login form tells an attacker which emails have accounts. I also made it take the same time: when the email doesn't exist, the code still runs one bcrypt check against a dummy hash. I measured it on the real server with 12 rounds: 0.213s for a wrong password and 0.215s for an unknown email.
- **The database decides duplicate emails, not my code.** A simple "look up the email, then insert" isn't enough, because two sign-ups at the same moment could both pass the lookup. The unique index on `email` is the real guard, and I turn its error into a 409. A test fires two sign-ups at once and checks there is exactly one account.
- **Passwords between 8 and 72 bytes.** bcrypt only looks at the first 72 bytes and silently ignores the rest. So a 100-character password would really only be 72 characters long. I refuse longer ones instead.
- **Only HS256 tokens are accepted.** That blocks the old trick of sending a token with `"alg": "none"` and no signature. There is a test for it, and for a token someone edited to claim another owner's id.
- **No default JWT secret anywhere.** Docker Compose refuses to start without `JWT_SECRET` in `.env`, and the app refuses one shorter than 32 characters.

**Tests got a real database.** Auth needs real rows, so I added a separate test database. Before the tests start it is migrated automatically, and every test wipes it first. As a safety net, the tests refuse to run unless the database name ends in `_test`, because they delete everything in it. The tests are now split into `unit` (no database) and `integration` (real Postgres).

**Where AI helped:** writing the service, middleware and most of the 25 auth tests. I checked each test name against the behaviour I wanted and asked for the attack cases (`alg: none`, edited token, expired token, wrong secret).

## Piece 2: Widget CRUD and embed snippets

**What I built:** create, list, get, edit and delete for widgets, plus `GET /widgets/:id/embed`, which returns the one-line script tag an owner pastes on their site. All of it sits behind the login check from piece 1.

**Tenant isolation is in the repository, not the routes.** Every method in `widget.repository.ts` takes `ownerId` as a required argument and puts it in the `WHERE` clause, so TypeScript won't let me call it without one. Edits and deletes are a single `UPDATE/DELETE ... WHERE id = ? AND ownerId = ?`, so there's no gap between "is it yours?" and "change it". Someone else's widget gets a 404 that is byte-for-byte the same as a widget that doesn't exist, so a curious tenant can't even learn which ids are real.

**I checked that the isolation tests actually bite.** I temporarily removed `ownerId` from the repository's lookups and ran the tests again: 5 isolation tests failed straight away. Then I put it back and everything passed. A test that still passes when the protection is gone isn't proving anything.

**Unknown fields are refused, not ignored.** If someone sends `ownerId` in the body to try to create or move a widget under another account, they get a 400 that names the field. Silently dropping it would also be safe, but refusing makes the attempt visible.

**A migration problem Prisma would have caused.** I changed `type` from free text to a real enum. Prisma's generated migration dropped the column and added it back, which deletes every existing widget's type, and fails outright on a table that already has rows. I rewrote it to convert the column in place (`ALTER COLUMN ... TYPE "WidgetType" USING ...`). I tested it by inserting an old-style widget first: after the migration its type was still `signup_form`. I also checked with `prisma migrate diff` that my hand-written SQL matches the schema exactly.

**Deleting a widget deletes its submissions.** The first migration blocked deleting a widget that had submissions, which would have shown up as a 500. I chose cascade: it's the owner's own data, and if they want to keep it they can switch the widget off (`isActive: false`) instead of deleting it.

**Where AI helped:** writing the schemas, service and tests. I chose cascade over a 409 after we talked through both options, and I asked for the "remove the protection and watch the tests fail" check.

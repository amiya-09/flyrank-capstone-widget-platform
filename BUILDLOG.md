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

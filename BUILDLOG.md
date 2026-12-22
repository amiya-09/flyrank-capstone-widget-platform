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

## Piece 3: The public submission endpoint

**What I built:** `POST /submissions/:widgetId`, the endpoint the widget on a customer's website sends its form to. No login, open to the whole internet. It checks which website is calling (CORS), checks the data against that widget's own fields, and stores it once, even if the visitor double-clicks.

**The widget id is in the URL, not the body.** Before a browser sends a cross-site POST with JSON, it first sends an `OPTIONS` "may I?" request, and that request has no body. If the widget id were only in the body, I couldn't look up which websites that widget allows when answering the preflight. With it in the URL, the preflight and the real POST go through the exact same checks.

**Owners choose which websites may use a widget.** I added `allowedOrigins` to widgets. If the bakery lists `https://sweetcrumbs.com`, a form send from any other website gets a 403, and the browser never even sends the real request. An empty list means any website, which keeps setup easy. I store origins in one normal form (`https://SweetCrumbs.com/` becomes `https://sweetcrumbs.com`) so the comparison can't be dodged with capital letters or a trailing slash. I echo the caller's origin back instead of `*`, with `Vary: Origin`, so a cache never hands one site's answer to another.

**What CORS doesn't do.** CORS is a rule browsers follow. curl or a bot script doesn't send an `Origin` header and doesn't care. So requests with no `Origin` are allowed through, and the real protection against those is rate limiting and the honeypot in the next piece. I wrote that down in the code so nobody mistakes CORS for security against scripts.

**Each widget validates its own fields.** The rules are built from the widget's field list: required fields must be filled in, emails must look like emails, nothing longer than `maxLength`, and any field the widget doesn't have is refused. Values are trimmed, and an empty optional field counts as not filled in. Broken JSON is a 400, anything over 10 KB is a 413, a non-JSON body is a 415. None of these can turn into a 500.

**Double clicks and retries are stored once (idempotency).** The widget will send a random `Idempotency-Key` header with each form send. If the same key arrives again with the same data, I return the first submission (with `Idempotent-Replayed: true`) and store nothing new. If the same key arrives with different data, that's a bug on the sender's side, so it gets a 422 instead of silently returning someone else's result. I compare the data with a fingerprint (a sha256 hash of the sorted fields), so the same fields in a different order still count as the same.

**The tricky part: two copies at the same instant.** "Look up the key, and insert if it's new" has a gap: two requests can both look, both find nothing, and both insert. The real guard is a unique index on `(widgetId, idempotencyKey)` in Postgres, so only one insert can win. The loser gets a unique-violation error, which I catch, and then it answers with the winner's row. A test fires 5 copies at once and checks there's exactly one row and every response has the same id. I switched the catch off to make sure the test bites: one of the five requests got a 500.

**Visitor IPs can't be faked.** Express can read the visitor's IP from the `X-Forwarded-For` header, but anyone can send that header. So by default it's ignored, and there's a `TRUST_PROXY` setting for when the API really runs behind one proxy. This matters even more in the next piece, because rate limits count per IP.

**A tooling snag.** `prisma migrate dev` refused to run in my non-interactive terminal. Instead I generated the migration SQL with `prisma migrate diff` against a temporary shadow database, applied it with `prisma migrate deploy`, and ran `migrate diff` again to confirm the schema and migrations match exactly.

**Where AI helped:** writing the middleware, the per-widget validation and the 38 tests. I asked for the "switch the protection off and watch the tests fail" checks again: removing the allowed-list check failed 3 tests, and removing the race handling failed the concurrency test.

## Piece 4: Abuse protection (rate limits and a honeypot)

**What I built:** two rate limits and a honeypot on the public submission endpoint. This is the protection that actually works against scripts. CORS from piece 3 only binds browsers.

**Two limits, because there are two kinds of flood.**

- **Per visitor IP, 10 a minute.** This stops one person or one bot hammering the form.
- **Per widget, 100 a minute in total.** This stops a flood spread across many IPs from burying one bakery's form. Another widget keeps working.

Over either limit, the visitor gets a 429 with a `Retry-After` header saying how many seconds to wait. Both numbers live in `.env`.

**Where each limit sits in the line of checks matters.**

- **The per-IP limit runs first, before the widget lookup.** A flood from one IP never reaches the database. It also counts sends to widgets that don't exist and sends with bad data, so junk can't be sent without limit.
- **The per-widget limit runs after the lookup.** If I keyed it on the raw id in the URL, someone could send millions of random ids and fill the server's memory with counters. Keying it after the lookup means only real, switched-on widgets ever get a counter.
- **The browser's preflight check doesn't count.** Otherwise every real send would cost two.

**The 429 carries CORS headers.** If it didn't, the browser would hide the answer from the widget, and the visitor would just see the form fail. With them, the widget can say "please wait a minute".

**The honeypot.** The widget's form will have a hidden field, `_hp`, that real visitors never see. Bots that fill in every input fill it in too.

- If `_hp` arrives filled in, I answer exactly like a real success: 201, the same shape, a fresh id and time, the same headers. But nothing is stored. Any difference would teach the bot what to change.
- The answer is the same even if the bot also sent bad data.
- The server logs one line with the widget id. It never includes the submitted values, because they can hold personal data.
- Widget field names must start with a letter (a rule from piece 2), so an owner can never create a real field called `_hp` by accident.

**I checked the tests bite.** I removed each protection in turn and re-ran the tests:

- Without the per-IP limit, 6 tests failed.
- Without the per-widget limit, 1 failed.
- Without the honeypot, 5 failed.

**Being honest about the limits.**

- The counters live in the server's memory. They reset on a restart, and two servers would each count separately. Production would use a shared store like Redis.
- The honeypot only catches simple bots. A bot that runs a real browser can leave the hidden field empty, but it still runs into the rate limits.

Both are written down in the README.

**Where AI helped:** writing the middleware and the 15 tests. I decided where each limiter sits in the line of checks, and I asked for the "remove it and watch the tests fail" checks again.

## Piece 5: Geo lookup with a backup provider

**What I built:** every submission now gets the visitor's country and city, looked up from their IP. The owner can see where signups come from. Two free providers are tried in order. If neither answers, the submission is saved anyway.

**The chain:**

1. Ask ip-api.com.
2. If that fails, ask ipapi.co.
3. If that fails too, save with `country`, `city` and `geoSource` set to null.

"Fails" means the provider is down, too slow (each one gets 1.5 seconds), answers with an error, or says we're over its limit. A new `geoSource` column records which provider answered, so the database itself shows whether A or B did the work.

**The rule I cared most about: a geo problem must never lose a signup.** The chain's `locate()` can't throw. Every failure is caught, logged and turned into "try the next one" or "no location". I proved the tests protect this. I changed the chain to throw when nobody answers, and the "all providers down" test got a 500 instead of 201.

**Providers sit behind a small interface.** Each provider is a `GeoProvider` with one method, `lookup(ip, signal)`, that throws on any failure. The chain doesn't know about HTTP, and the adapters don't know about fallbacks. That's why the tests can use two fake providers, one that answers and one I can switch "down" or "hang", without any network calls. Swapping in a paid provider later would be one new adapter.

**A bug the timeout test caught.** When a provider runs out of time, I abort its request. A real fetch then fails with its own "aborted" error, and that error sometimes won the race against my timer. So the log said "aborted" instead of "timeout". Now, if the request was aborted, the reason is always reported as "timeout". The same test also covers a provider that ignores the abort completely: the chain still moves on.

**Don't make every visitor wait for a broken provider.** Without help, if ip-api.com hangs, every visitor waits 1.5 seconds before we try the backup. So after a provider fails, I skip it for 30 seconds. On the real server, the first send with both providers unreachable took 0.04 seconds (they failed fast). The next one skipped both and took 0.004 seconds.

**Small things that matter:**

- Private IPs like `127.0.0.1` and `192.168.x.x` are never sent to a provider. Nobody can place them, and they'd waste the free quota.
- Repeats with the same Idempotency-Key, honeypot hits and invalid sends never cost a lookup.
- The log lines never include the visitor's IP.
- Node's fetch only says "fetch failed", so I add the real cause (like `ENOTFOUND`) to the log line.

**Honest limits.** The lookup happens before the save, so the worst case adds about 3 seconds. The free tiers are small: ip-api.com allows 45 a minute over plain HTTP, and ipapi.co has a daily cap. Both are in the README.

**Where AI helped:** writing the adapters, the chain and the 38 new tests. I chose to look up before saving rather than in a background job, and I asked for the cool-down and the "never fail" mutation check.

## Piece 6: Confirmation email as a background job

**What I built:** a thank-you email to the visitor after they sign up, sent by a background worker from a job table in Postgres. The brief's rule is that a failing email must never stop the submission from being saved, and the design makes that true.

**How it works:**

1. When a submission is saved, a `Job` row ("send the confirmation email for submission X") is written in the same transaction. Either both rows exist or neither does, so a crash can't leave a signup with no email planned.
2. The visitor gets their 201 immediately. Nobody waits for email.
3. A worker inside the API checks the job table every 2 seconds. It claims due jobs and sends the email to the address from the form's first email field.
4. If sending fails, the job goes back to "pending" with a later `runAt`: 10 seconds, then 60 seconds. After 3 failed tries it is marked failed.
5. Through all of this, the submission row itself is never touched. Only its `notificationStatus` moves from `pending` to `sent`, `failed`, or `skipped` (when the form has no email field).

**Why Postgres and not a queue service?** We already have Postgres, and the project has to cost $0 with nothing extra to run. Postgres has exactly the feature a job queue needs: `FOR UPDATE SKIP LOCKED`. When a worker claims jobs, it locks those rows. Any other worker skips locked rows instead of waiting, so two workers can never take the same job. The claim is one `UPDATE ... WHERE id IN (SELECT ... FOR UPDATE SKIP LOCKED) RETURNING ...` statement.

**My first concurrency test was too weak.** I removed `SKIP LOCKED` to check that the "two workers never send the same email" test would fail. It still passed. Two workers with a 5 ms pause between sends almost never claimed at the same instant, so the race never happened. I rewrote it: 40 jobs, four workers claiming at the same moment, over and over, counting how many times each job ran. Without the lock, it failed in 3 of 3 runs, because jobs ran twice. With the lock, it passed in 3 of 3. A concurrency test that can't fail proves nothing. You have to make the race likely and then check it actually bites.

**What if a worker crashes mid-send?** Its job would sit in "running" forever. So a job locked more than 5 minutes ago counts as abandoned and is picked up again. That makes email "at least once": in a rare crash the visitor could get a second email.

I asked how to close that gap. Our code can't do it alone. Sending the email and marking the job done happen in two different systems, and nobody can unsend an email. So after a crash there's no way to know whether it went out. The fix has to involve the email provider: every try of the same email now carries the same `idempotencyKey` (`confirmation-email-<job id>`). A provider like Resend remembers keys for 24 hours and refuses to send one twice. That's longer than our retries take, so retrying becomes safe. A test checks that a retry reuses the first try's key and that a different email gets a different key. When I changed the key to include the attempt number, the test failed. The console sender just prints the key, so the README still says honestly that the duplicate is only prevented with a provider that supports keys.

**Time zones.** Prisma stores timestamps in UTC without a time zone. So in raw SQL I compare against `now() AT TIME ZONE 'UTC'`, never bare `now()`, which would depend on the database session's time zone setting.

**Small things:**

- The email sits behind an `EmailSender` interface. The default sender writes one log line with the address masked (`v***@example.com`), so it's $0.
- `EMAIL_MODE=fail` makes every send fail, for the demo.
- A bug in one job doesn't stop the other jobs in the same pass.
- On shutdown the worker finishes the email it's sending before the database closes.

**On the real server** with `EMAIL_MODE=fail`, the submission answered 201 in 0.014 seconds. Over the next minute and a bit, the log showed three failed tries and "giving up", and the row ended as `notificationStatus: failed`, still stored.

**Where AI helped:** writing the worker, the repository SQL and the 22 new tests. I asked for the "remove `SKIP LOCKED` and watch it fail" check, and that's what showed the first test was too weak.

## Piece 7: Widget delivery

**What I built:** the part a customer's website actually downloads. That's a small public config endpoint, the widget script itself, and a tiny loader in between, so the one-line snippet never has to change.

**The caching problem.** A script on someone else's website has two bad options. If you cache it for a long time, a bug fix takes days to reach visitors. If you never cache it, every visitor downloads the whole widget on every page. I split it in two:

1. `/widget.js` is what the snippet points at. It's a few lines that say "the real widget is at `/widget/83a808b4665b/widget.js`". Browsers keep it for 5 minutes.
2. The real widget lives at a URL with a version in it. The version is the first 12 characters of the SHA-256 of the code, so changing even one character gives a new URL. That file can be cached for a year (`immutable`), because the code at that URL never changes.

A release changes the version, the loader points at the new URL, and within 5 minutes every website has it. I tried this on the real server. I changed one line of CSS and restarted, and the loader moved from `0422d39da677` to `83a808b4665b`. The old URL now redirects to the new one, so a page still holding an old loader doesn't break.

**The config.** `GET /widgets/:id/config` returns what to draw: title, fields, button text, colours and where to send the form. It's cached for 60 seconds, then the browser may keep using it for 5 more minutes while it fetches a fresh copy. It also has an ETag, so an unchanged config costs a 304 with no body. I build the answer field by field instead of sending the database row. That way a new column on the widget table can never leak to the public by accident, and a test checks that no owner id or private setting is in it. If the owner restricted which websites can use the widget, other websites get a 403, so it doesn't even render there.

**The widget on the page.** It's plain JavaScript with no build step, but I still have TypeScript check it against the browser's DOM types (`// @ts-check` plus a small `tsconfig.widget.json`).

- It draws inside a shadow DOM. I tested it on a page whose CSS makes everything green, sets a serif font and hides every input and button. The widget looked exactly the same.
- Every piece of owner text goes in with `textContent`. A title like `<b>your</b>` shows up as those characters, and never becomes HTML on the customer's page.
- It adds the hidden `_hp` honeypot field from piece 4.
- The `Idempotency-Key` belongs to one exact set of answers. If the connection drops and the visitor presses the button again, the same key goes out, so the signup is stored once. If they change their answers, it's a new send with a new key. In the browser check, I made the first send fail with a dropped connection. The retry carried the same key, and the database had exactly one row.
- It shows the right message for 201, 400 (under each field), 429 and "no answer". It never throws into the host page.

Several snippets on one page share one copy of the widget. The loader puts each widget on a queue (`window.FlyRankWidgetQueue`) and adds the widget's script tag only once. When the widget script arrives, it draws everything on the queue and swaps the queue for one that draws straight away. A unit test runs the real loader against a tiny fake page to check this.

**A small trap in my browser check.** For a floating widget, the box the loader adds has no size, because the card inside floats above the page. So Playwright called it "hidden" and timed out waiting for it. The widget was fine. The check has to wait for the box to exist, not for it to be visible. I'll remember this for the real render test in piece 8.

**Honest limits.** Because of the cache, an owner's edit takes about a minute to show, and a switched-off widget can still be drawn for a few minutes. Its submissions are refused right away, because the submission endpoint never uses the cache. The config and scripts have no rate limit of their own. They're cheap, and their cache headers are meant for a CDN.

**Where AI helped:** writing the loader, the widget and the 25 new tests. I chose the hash-in-the-URL versioning and the redirect for old versions, and I asked for the mutation checks: removing the cache header, sending the raw row and dropping the origin check each made a test fail.

## Piece 8: Customer test page and a real-browser test

**What I built:** a pretend customer website and a test that opens it in a real browser. Until now everything was tested with HTTP calls. The brief asks for proof that the widget actually renders on a website we don't own, and only a browser can show that.

**The bakery.** `customer-site/server.js` is a tiny Node server with no dependencies. It serves a "Sweet Crumbs Bakery" page with the exact one-line snippet an owner would paste, for whichever widget is in `?widget=`. Only a real widget id ever goes into the page, so the URL can't inject anything. The page's own CSS is deliberately rude: it sets every element's font and colour and hides every input and button. That's on purpose, to prove the shadow DOM from piece 7 holds. It runs on its own port (4000), so to the browser it's a different website from the API. `docker compose up` starts it too, so it's ready for the demo.

**The browser test.** A third Jest project (`tests/browser`) starts the API on `127.0.0.1` and the bakery on `localhost`, each on a random port. Then it drives headless Chromium through Playwright and checks seven things:

- the form renders from the snippet
- a sign-up shows the thank-you and stores one row for the right widget and owner
- a dropped connection is retried without a duplicate
- a server-side field error shows under the field
- a bot filling the honeypot sees "Thanks" but nothing is stored
- the widget doesn't appear on a website the owner didn't allow
- the third quick send shows "please wait a minute"

**A better duplicate test than last time.** In piece 7's manual check I cut the connection before the request left the browser. That proves the key is reused, but the server never saw the first send, so there was nothing to duplicate. The dangerous case is the opposite: the server saves the signup and the answer is lost on the way back. The visitor sees "Couldn't connect" and presses the button again. Now the test does exactly that. It lets the request through, then drops the reply. At that point the database already has one row. After the retry it still has one. When I made the widget create a new key on every click, this test failed.

**All seven passed on the first run, so I didn't trust them yet.** I broke six things one at a time:

| What I broke | Result |
|---|---|
| `innerHTML` instead of `textContent` | 1 failed |
| a new key per click | 1 failed |
| no honeypot field | 2 failed |
| no shadow DOM | 6 failed |
| a 429 without CORS headers | 1 failed |
| the config without the origin check | 1 failed |

The 429 one is a nice lesson. Without CORS headers the browser hides the answer from the widget completely, so the visitor would see "Couldn't connect" instead of "please wait".

**A test run that hung for minutes.** The "no shadow DOM" break didn't fail quickly. It hung. With the bakery's CSS hiding the inputs, Playwright's `fill()` waited for them to become visible, and by default Playwright actions wait without a time limit. So every test sat until Jest's 30-second limit. I set a 5-second default on the page, and the broken run now fails in seconds with a clear "element is not visible" message. A test suite should fail fast when something is broken, not just eventually.

**The cost.** The browser test needs Playwright and a Chromium download of about 150 MB, once (`npx playwright install chromium`). I kept it inside `npm test` because the brief lists widget rendering among the required tests. Without the browser, `npx jest --selectProjects unit integration` still runs everything else.

**Where AI helped:** writing the bakery server and the seven browser tests. I chose to keep the browser test in `npm test`, and I asked for the "save it, then lose the answer" version of the duplicate test and for the six mutation checks.

## Piece 9: The owner dashboard

**What I built:** the two routes where a bakery owner finally sees their signups. `GET /widgets/:id/submissions` lists one widget's signups. `GET /dashboard/stats` gives the numbers across all their widgets. This also finishes the tenant isolation proof. Widgets were proven in piece 2, and now submissions are too.

**The list.** Newest first, 20 per page by default, up to 100. Each signup shows:

- what the visitor typed
- when it came in
- country, city and which geo provider answered
- the confirmation email status

I left the visitor IP out. The owner doesn't need it, and the less personal data we hand out, the better.

**Why a cursor instead of page numbers.** With `?page=2`, the database skips the first 20 rows and returns the next 20. If a new signup arrives while the owner is reading page 1, everything shifts down by one, and the first row of page 2 is a row they already saw. So instead, each page ends with a `nextCursor`, which is the time and id of the last signup on the page. The next page simply asks for "older than that one". New signups land at the top and can't push anything around. A test adds a signup between two page loads and checks that page 2 is exactly what it should be.

The id matters too. Two submissions can arrive in the same millisecond. If the cursor only held the time, "older than 08:00:00.000" would skip the other rows from that same millisecond. A test with three submissions at exactly the same moment caught this. When I took the id tie-break out, paging through 5 signups returned only 3: two signups from that millisecond silently vanished.

**The stats.** For the last 7 to 90 days (default 30), counted in whole UTC days:

- totals, all time and in the period
- one number per day, with empty days filled in as 0 so a chart has no holes
- per widget, including widgets with no signups yet
- the top 10 countries
- how many confirmation emails were sent, failed, skipped or are still pending

It's five small SQL queries, and every one joins to the widget and filters by the owner id from the token. The tests use a fixed clock, so "today" is always 21 December and the day buckets are exact. One test puts submissions at 23:59:59 and at 00:00:00 to check they land on the right side of midnight.

**Isolation, layered.** Listing submissions checks twice. First the service asks "is this widget mine?" and answers 404 if not. Then the list query itself also filters by the owner. When I removed only the first check, the rival didn't get anyone's data, just an empty list with a 200. That's the second layer doing its job, but the answer was wrong (it should be 404), and 3 tests caught it. Removing both layers failed 4 tests. Removing the owner filter from the stats failed the "rival sees zeros" test. `?ownerId=` in the query string is refused with a 400, so the owner can only ever come from the token.

**Honest limit.** The stats are computed fresh on every request. That's fine for thousands of signups. At millions, I'd keep daily totals in a summary table updated as signups arrive.

**Where AI helped:** writing the repository SQL, the cursor code and the 27 new tests. I chose cursor paging over page numbers and leaving the IP out, and I asked for the "two submissions in the same millisecond" test and the mutation checks.

## Piece 10: The submission pack

**What I built:** nothing new for visitors or owners. This piece is about the person who picks the project up after me: can they run it, see it working and check every claim, without asking me anything?

**Demo data.** `npm run seed` (or `docker compose exec api node dist/seed/run.js` in Docker) creates one owner, Sweet Crumbs Bakery, with two widgets and 12 signups from the last week. I picked the data so the dashboard has something to say:

- signups from a few countries
- three with no location, as if every geo provider had been down
- two confirmation emails that failed

The newsletter widget only accepts the demo bakery website, so the origin check shows up in the demo too.

Running the seed twice was the first thing I worried about. It deletes and rebuilds only the demo owner, by email, inside one transaction. Two tests break it on purpose. When the delete skipped the owner filter (`deleteMany({})` instead of "this owner's widgets"), the "never touches another owner's data" test failed. When I took the cleanup out, the second run crashed on the unique email. The widgets go through the same Zod schema as the API, so the seed can't create a widget the API would refuse.

One small catch: without help, both widgets get the exact same `createdAt` (I checked: both `14:13:55.256`). Inside one transaction, Postgres's `now()` is the same for every row, so "newest first" had nothing to sort by. I set the times by hand: the widgets are 10 and 9 days old, older than their first signup. My first order test still passed without the fix, by luck of the tie, so I added a check that the two times differ and come before the oldest signup. That one fails when the fix is taken out.

**The README.** "Architecture (planned)" is now the real thing. It has a Mermaid diagram of the three paths, the layers and the outside systems, and two small text diagrams: what happens to one submission, and how the widget gets onto a website. "Run it" is now: copy `.env`, `docker compose up`, seed, then a two-minute tour. The tour opens the bakery page, logs in, looks at the dashboard, and then tries to break it.

**Following my own README.** I cloned the repo into an empty folder, used an empty database, and did exactly what the README says. It found one real bug. `npm run customer-site` ignored `.env`, while the README said it used it. The demo site is plain Node with no dependencies, so nothing loaded the file, and it started on port 4000 pointing at the wrong API. I fixed it with Node's built-in `process.loadEnvFile`. Variables that are already set (like the ones docker compose passes) still win over the file. After that, every step of the tour gave the answer the README promised: a 201 from the bakery page, the dashboard numbers, then a 400, a 413, a 429, a 401 and a 404.

**Honest gap.** This machine has no Docker daemon, so I couldn't run `docker compose up` itself. I checked the compose file with `docker compose config` and ran each step the container runs (migrate, the built server, the built seed) by hand. Before submitting, I will run `docker compose up --build` once on my own laptop. (Done later, see "After piece 11".)

**Where AI helped:** writing the seed, its tests and the README diagram, and running the fresh-clone check. I picked the demo data and asked for the fresh-clone run. That run is what caught the `.env` bug.

## Piece 11: Demo prep

**What I built:** two small switches, the demo script, and a rehearsal. The brief's gate for this phase is "you've run the § 13 script twice". Before writing anything, I checked the brief's demo script and its six probes against the system as it was. Two steps would have failed on a laptop.

**No location on a laptop.** On my laptop, every visitor IP is local: `127.0.0.1`, or Docker's `172.x`. Back in piece 5, I made sure local IPs are never sent to the geo providers, because they can't place them and it wastes the free quota. That was the right call, but it means the demo's "enriched with location data" would show an empty country. I added `GEO_DEMO_PUBLIC_IP`. When the visitor's IP is local, the chain looks up that public IP instead. The visitor's real IP is still the one stored and rate-limited, and a test checks exactly that. It's empty by default, it refuses a local address, and it never replaces a real public visitor IP. When I made it replace every IP, the "never replaces a real public IP" test failed.

**Killing provider A, live.** The fallback was only provable in tests, with fake providers. I chose a setting plus a quick restart over a live switch endpoint, because an endpoint would be one more thing on the internet to secure. `GEO_PROVIDERS_DOWN=ip-api.com docker compose up -d api` restarts only the API. Provider A then fails like a dead service, with the log line `geo: ip-api.com failed (switched off by GEO_PROVIDERS_DOWN), trying ipapi.co`. Everything else is the real code: the chain, the cool-down and provider B's real adapter. Two details I cared about:

- A typo like `ip-api` stops the API from starting. Otherwise the demo switch would silently do nothing, and the demo would "prove" a fallback that never happened.
- When any switch is on, the first log lines say so (`demo: ...`), so I can't forget one is on.

Probe 5 (email throws) already worked with `EMAIL_MODE=fail` from piece 6.

**DEMO.md.** The seven steps from the brief, with the exact commands, what I should see, and what to say. It also has a table showing where each of the six probes happens, a "what if it goes wrong" list, and the handful of lines I should be able to explain cold.

**Rehearsing it.** The build machine can't reach the internet, so I ran two small local stand-ins in place of ip-api.com and ipapi.co. They answer in the real formats, and the real provider code called them. I ran the whole script five times, including a real Chromium signing up on the bakery page. The first run caught two mistakes in DEMO.md and my rehearsal:

- My browser check read the "Sending..." text from the hidden form after success, so I made it wait for the actual thank-you message instead.
- I had written that `http://[::1]:3000` counts as "a different visitor" without Docker. That's true on most laptops, but this machine has no IPv6, so the request failed. I changed it to the machine's own network address, which worked.

The other four runs gave the same results every time: 201 and a location, then 400, 400, 413, 403, a fake 201 for the honeypot, 429s, provider B taking over, no location with both down, and a 201 with the email failing.

One thing the rehearsal showed that I didn't expect: in step 6, nine emails failed, not one. The script restarts the API faster than the worker's 2-second poll, so the emails from the step 4 burst were still waiting, and they all hit the failing sender. Nothing was lost. Those jobs stay in the table across restarts and retry later, which is the point of keeping them in Postgres. At a human pace, they're sent long before step 6.

**Honest gap.** I couldn't run the Docker-only lines here (`docker compose up -d api` and `docker compose exec customer-site ...`). I'll do one full run-through with Docker on my laptop, with the real providers, before the demo. (Done, see "After piece 11".)

**Where AI helped:** writing the switches, their 10 tests, DEMO.md and the rehearsal script, and running the rehearsals. I chose the setting-plus-restart approach and read every step of the script against the brief.

## After piece 11: the first real Docker run on my laptop

The first `docker compose up --build` on my own laptop built fine, then stopped with `Bind for 0.0.0.0:5432 failed: port is already allocated`. Another project of mine already runs a Postgres container on 5432, and I can't stop it. Our compose file had the port fixed at `5432:5432`, so the database couldn't start, and the API never started either.

The API doesn't even use that port. It reaches the database inside Docker at `db:5432`. The host port is only for me, when I run `npm run dev` or the tests against the Docker database. So I made it a setting: `POSTGRES_HOST_PORT` in `.env`, with 5432 as the default. On my laptop I set it to 5434. An evaluator whose machine already runs Postgres can do the same, and the README and DEMO.md now say so next to the error message.

This is exactly the kind of thing only a run on a different machine finds. The build machine had nothing else on 5432.

The rest of that first laptop run found three more snags, all in my instructions rather than the app:

- Port 4000 was taken by an old `npm run dev` of mine. I stopped it.
- The API refused to start with `GEO_DEMO_PUBLIC_IP: Must be a public IP address`. I had copied the `%` that zsh prints after `curl -s https://ifconfig.me`, because that command ends without a line break. The startup check caught it, which is exactly what it's for. DEMO.md now uses `curl -s -4 https://ifconfig.me; echo`.
- The Mac's shell, zsh, doesn't accept `#` comments typed at the prompt. The `j` helper line in DEMO.md had one at the end and gave `parse error near '#'`. I checked this in a real zsh. The setup block now starts with `setopt interactivecomments` (only in zsh), and every command block in DEMO.md passes a syntax check in both zsh and bash.

With those fixed, I ran DEMO.md from step 1 to step 7 with Docker and the real geo providers, and every step gave the answer the script promises. The closing dashboard showed 22 submissions: the seed's 12 plus my 10, all 10 of mine with a real location. One thing I liked seeing: the email from step 6, where I had switched email to fail, didn't stay failed. Step 7 turns every switch off, and the job's next retry sent it. That's the reason the email is a job in the database and not a fire-and-forget call. The transcript is in EVIDENCE.md. This closes the two "honest gaps" I left in pieces 10 and 11.

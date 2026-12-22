# Demo script (6 minutes)

This is the flow from the brief (§ 13), with the exact commands, what you should see, and what to say. The brief's six acceptance probes are all part of it; the table at the end shows where each one happens.

Rehearse it twice before the real thing. I rehearsed every step twice without Docker (the same commands, with the API restarted by hand instead of `docker compose up -d api`, and local stand-ins for the two geo services). The Docker-only lines couldn't run on the build machine, so I then did one full Docker run-through on my laptop with the real geo providers (transcript in [EVIDENCE.md](EVIDENCE.md)). If you change machines, do one again: that first laptop run found four setup snags, all now fixed in the script or covered under "If something goes wrong on the day".

## Before the demo (10 minutes, once)

1. **Find your public IP** and put it in `.env`. On a laptop every visitor IP is local (`127.0.0.1`, or Docker's `172.x`), and local IPs are never sent to the geo providers. With this set, local visitors are looked up as your public IP. The real visitor IP is still the one stored and rate-limited.

   ```bash
   curl -s -4 https://ifconfig.me; echo    # e.g. 49.36.12.34 (copy only the digits and dots, not a trailing %)
   # in .env:
   GEO_DEMO_PUBLIC_IP=49.36.12.34
   GEO_PROVIDERS_DOWN=
   EMAIL_MODE=console
   ```

2. **Start everything in the background, then seed.**

   ```bash
   docker compose up --build -d
   docker compose exec api node dist/seed/run.js
   ```

3. **Open two terminals.**
   - Terminal 1, the API log: `docker compose logs -f api`. A restart (steps 5 and 6) can end the stream; if it stops, run the same command again.
   - Terminal 2, the commands below. Paste this first. The first line lets the Mac's shell (zsh) accept the `#` comments in later steps. These settings last only for that terminal window; paste them again in a new one.

   ```bash
   [ -n "$ZSH_VERSION" ] && setopt interactivecomments
   API=http://localhost:3000
   SITE=http://localhost:4000
   j() { node -pe "const d=JSON.parse(require('fs').readFileSync(0)); JSON.stringify($1, null, 2)"; }
   TOKEN=$(curl -s -X POST $API/auth/login -H 'Content-Type: application/json' \
     -d '{"email":"demo@sweetcrumbs.test","password":"sweetcrumbs-demo-1"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).token')
   AUTH="Authorization: Bearer $TOKEN"
   ```

4. **Open one browser window**, ready to go to `http://localhost:4000`.

Checks before you start: `curl $API/health` says `"database":"up"`, and the only `demo:` line at the top of the log is `demo: local visitor IPs are geo-located as GEO_DEMO_PUBLIC_IP`. Any other `demo:` line means a switch was left on.

## The 6 minutes

### 1. Create a widget and show the snippet (45 s)

```bash
WIDGET=$(curl -s -X POST $API/widgets -H "$AUTH" -H 'Content-Type: application/json' -d '{
  "type": "signup_form",
  "title": "Get 10% off your first order!",
  "description": "Join the Sweet Crumbs list.",
  "buttonText": "Subscribe",
  "fields": [
    { "name": "email", "label": "Your email", "kind": "email", "required": true },
    { "name": "firstName", "label": "First name", "kind": "text" }
  ],
  "displayOptions": { "position": "inline", "primaryColor": "#b45309" },
  "allowedOrigins": ["http://localhost:4000"]
}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).widget.id')

curl -s $API/widgets/$WIDGET/embed -H "$AUTH" | j d.snippet
```

You see: `"<script src=\"http://localhost:3000/widget.js?id=…\" async></script>"`

Say: "The owner id comes from the token, never from the body. Another owner asking for this widget gets a 404, the same as a widget that doesn't exist."

### 2. The widget on a website I didn't build (30 s)

Open `http://localhost:4000/?widget=<the id>` (run `echo "$SITE/?widget=$WIDGET"` and click it).

Say: "This bakery page runs on port 4000, a different origin from the API. Its only link to us is that one script tag. Its CSS hides every input and button on the page, and the form still looks right, because it's drawn in a shadow DOM."

### 3. Submit, and see it in the dashboard with a location (45 s)

Sign up in the browser with any email. The success message appears. In the log:

```
email: sent to y***@example.com subject="Thanks for signing up: Get 10% off your first order!" key=confirmation-email-…
job … confirmation_email: done (attempt 1/3)
```

```bash
curl -s "$API/widgets/$WIDGET/submissions?limit=1" -H "$AUTH" | j 'd.submissions[0]'
```

You see `country`, `city` and `"geoSource": "ip-api.com"`, and a moment later `"notificationStatus": "sent"`. The visitor IP is never in the answer.

### 4. Attack it (1 min 30 s)

```bash
# Invalid data -> 400 with the field named
curl -s -w ' [%{http_code}]\n' -X POST $API/submissions/$WIDGET -H 'Content-Type: application/json' \
  -d '{"data":{"email":"not-an-email"}}'

# Broken JSON -> 400, a 20 KB body -> 413 (never a 500)
curl -s -w ' [%{http_code}]\n' -X POST $API/submissions/$WIDGET -H 'Content-Type: application/json' -d '{"data":'
head -c 20000 /dev/zero | tr '\0' a | sed 's/.*/{"data":{"email":"&@x.com"}}/' | \
  curl -s -w ' [%{http_code}]\n' -X POST $API/submissions/$WIDGET -H 'Content-Type: application/json' --data-binary @-

# A website that isn't allowed -> the browser's preflight gets 403 and no CORS header
curl -s -i -X OPTIONS $API/submissions/$WIDGET -H 'Origin: https://evil.example' \
  -H 'Access-Control-Request-Method: POST' | grep -iE '^HTTP|access-control-allow-origin'

# A bot filling the hidden honeypot field -> a normal-looking 201, nothing stored
curl -s -w ' [%{http_code}]\n' -X POST $API/submissions/$WIDGET -H 'Content-Type: application/json' \
  -d '{"data":{"email":"bot@spam.example","_hp":"http://cheap-pills.example"}}'

# A burst -> 429s
for i in $(seq 1 12); do curl -s -o /dev/null -w '%{http_code} ' -X POST $API/submissions/$WIDGET \
  -H 'Content-Type: application/json' -d "{\"data\":{\"email\":\"burst$i@example.com\"}}"; done; echo
```

You see: `400`, `400`, `413`, `403` with no `access-control-allow-origin`, `201` (and `[spam] honeypot triggered` in the log), then a row of `201`s ending in `429`s. The burst gets fewer `201`s than 12 minus 2, because the bad requests above count toward the same per-IP limit of 10 a minute.

**A normal request right after still succeeds.** The limit is per visitor IP, so this IP stays blocked for up to a minute, but everyone else is served:

```bash
curl -s $API/health                                     # 200: the API is fine
curl -s -o /dev/null -w '%{http_code}\n' $API/widgets -H "$AUTH"   # 200: owners aren't limited
# A different visitor (the bakery container has its own IP):
docker compose exec customer-site node -e "fetch('http://api:3000/submissions/$WIDGET',{method:'POST',
  headers:{'Content-Type':'application/json'},body:JSON.stringify({data:{email:'neighbour@example.com'}})})
  .then(r=>console.log(r.status))"
# -> 201
```

Without Docker (`npm run dev`), send the same request to your laptop's network address instead of `localhost` (on a Mac: `curl ... http://$(ipconfig getifaddr en0):3000/submissions/$WIDGET`). To the API that's a different visitor IP from `127.0.0.1`.

Say: "One noisy visitor gets 429 with a Retry-After. The service stays up for everyone else."

### 5. Kill the primary geo provider, live (1 min)

```bash
GEO_PROVIDERS_DOWN=ip-api.com docker compose up -d api      # restarts only the API, about 5 s
until curl -s $API/health >/dev/null; do sleep 1; done; echo up
```

The log says `demo: geo provider(s) switched off by GEO_PROVIDERS_DOWN: ip-api.com`. Reload the bakery page and sign up with a new email. The log shows:

```
geo: ip-api.com failed (switched off by GEO_PROVIDERS_DOWN), trying ipapi.co
```

```bash
curl -s "$API/widgets/$WIDGET/submissions?limit=1" -H "$AUTH" | j 'd.submissions[0]'
# "geoSource": "ipapi.co", with country and city
```

Optional, if there's time (probe 4, part 2): `GEO_PROVIDERS_DOWN=ip-api.com,ipapi.co docker compose up -d api`, sign up again, and the row is stored with `country: null`.

The restart also clears the rate-limit counters from step 4 (they live in memory), which is why the browser can sign up again straight away.

### 6. Break the email, the submission still succeeds (1 min)

```bash
EMAIL_MODE=fail docker compose up -d api
until curl -s $API/health >/dev/null; do sleep 1; done; echo up
```

Reload the bakery page and sign up. The visitor sees the success message, and the log shows:

```
job … confirmation_email: failed (attempt 1/3): …; retrying in 10s
```

```bash
curl -s "$API/widgets/$WIDGET/submissions?limit=1" -H "$AUTH" | j 'd.submissions[0]'
# stored, "notificationStatus": "pending" (it retries after 10 s and 60 s, then "failed")
```

Say: **"Non-critical failures never break the main path."** The email is a job in the database, written in the same transaction as the submission. The visitor got their 201 before the email was even tried.

### 7. Close on the dashboard (30 s)

```bash
docker compose up -d api        # every switch back off
until curl -s $API/health >/dev/null; do sleep 1; done
curl -s "$API/dashboard/stats?days=7" -H "$AUTH" | j '{totals: d.totals, countries: d.countries, emails: d.emails}'
```

Say: "Submissions, stats and locations, for this owner only. My application safely accepts data from websites I don't own."

## The six acceptance probes

| Probe | What the evaluator does | Where it happens above | What they see |
|---|---|---|---|
| 1 | Valid submission from the second-origin page, then the dashboard | Steps 2 and 3 | 201, then the row in `GET /widgets/:id/submissions` |
| 2 | Malformed and oversized payloads | Step 4 | 400 `MALFORMED_JSON` and 413 `PAYLOAD_TOO_LARGE`, as JSON |
| 3 | A burst, then a normal request | Step 4 | 429s, then 200/201 for everyone except the blocked IP (blocked for up to 60 s) |
| 4 | Provider A off, then both off | Step 5 | Enriched by `ipapi.co`, then stored with `country: null` |
| 5 | Email forced to throw | Step 6 | 201, stored, `notificationStatus` pending then failed |
| 6 | Honeypot filled | Step 4 | 201 that looks real, nothing stored, `[spam] honeypot triggered` in the log |

**If an evaluator sends the "normal request" in probe 3 from the same IP as the burst**, it gets 429 too, for up to 60 seconds. That is on purpose: the limit is per visitor IP. Show `/health`, an owner route and a second visitor (step 4) to prove the service keeps serving.

## If something goes wrong on the day

- **`GEO_DEMO_PUBLIC_IP: Must be a public IP address` in `docker compose logs api`.** The value in `.env` has something extra, usually the `%` zsh prints after `curl -s https://ifconfig.me`. Keep only digits and dots, then `docker compose up -d`.
- **`address already in use` for port 4000.** Something else on the Mac is using it, often an old `npm run dev`. Find it with `lsof -nP -iTCP:4000 -sTCP:LISTEN`, stop it if you don't need it (`kill <PID>`), then `docker compose up -d`.
- **`port is already allocated` for 5432 when starting.** Another Postgres (another project's) is using that port. Set `POSTGRES_HOST_PORT=5434` in `.env` and run `docker compose up -d` again. No need to stop the other one.
- **No location in step 3.** `GEO_DEMO_PUBLIC_IP` isn't set, or the laptop is offline. The submission is still stored (that's the point), so carry on and say so.
- **The bakery page shows nothing.** Check the URL has the new widget id, and the widget has `allowedOrigins: ["http://localhost:4000"]`. The browser console has one warning that says why.
- **Every submission says "Too many tries".** The step 4 burst blocked your IP. Wait a minute, or restart the API (`docker compose up -d api`), which clears the in-memory counters.
- **The login token stopped working.** Tokens last an hour. Run the `TOKEN=` line again.
- **Start again from a clean state.** `docker compose exec api node dist/seed/run.js` rebuilds the demo owner and removes the widget from step 1.

## Lines you may be asked to explain

The brief says the evaluator will pick 2 or 3 lines. These are the ones most worth knowing cold:

- `src/repositories/widget.repository.ts`: every query has `ownerId` in its `where`. That's why another owner's widget is a 404.
- `src/routes/public/submissions.routes.ts`: the order of checks. The per-IP limiter comes first, before any database work; the per-widget limiter comes after the widget lookup.
- `src/geo/geoChain.ts`, `locate()`: the loop over providers, the timeout race, the cool-down map, and `return NOTHING` at the end. It never throws.
- `src/repositories/submission.repository.ts`: the submission and its email job in one transaction, and the unique `(widgetId, idempotencyKey)` that makes a double send store once.
- `src/jobs/worker.ts` and `job.repository.ts`: `FOR UPDATE SKIP LOCKED`, so two workers never take the same job, and the backoff (10 s, 60 s, then failed).
- `widget/widget.js`: `attachShadow` and `textContent` (never `innerHTML`), so the host page can't restyle it and owner text can never become HTML.

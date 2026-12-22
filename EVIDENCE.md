# Evidence

One pasted proof per Definition-of-Done box (brief § 6): a test name and its output, a curl transcript, or a log line. A box is ticked only when its proof is below it.

## Widget management

- [x] Authenticated CRUD endpoints for widgets; requests without valid auth are rejected.

  Tests (`tests/integration/widgets.test.ts`):

  ```
  every widget route needs a login
    ✓ POST /widgets returns 401 without a token
    ✓ GET /widgets returns 401 without a token
    ✓ GET /widgets/some-id returns 401 without a token
    ✓ PATCH /widgets/some-id returns 401 without a token
    ✓ DELETE /widgets/some-id returns 401 without a token
    ✓ GET /widgets/some-id/embed returns 401 without a token
    ✓ returns 401 with a bad token and creates nothing
  create, read, update, delete
    ✓ POST /widgets creates a widget with defaults and returns its embed snippet
    ✓ GET /widgets lists my widgets, newest first
    ✓ GET /widgets/:id returns one of my widgets
    ✓ PATCH /widgets/:id changes only what is sent and merges displayOptions
    ✓ PATCH can clear the description with null
    ✓ DELETE /widgets/:id returns 204 and deletes the widget and its submissions
    ✓ GET /widgets/:id/embed returns the snippet for that widget
    ✓ returns 404 for a widget id that does not exist, including junk ids
  ```

  curl against the running server:

  ```
  $ curl -X POST localhost:3000/widgets -H 'Content-Type: application/json' -d '{}'
  {"error":{"code":"MISSING_TOKEN","message":"Log in and send your token as \"Authorization: Bearer <token>\""}}  HTTP 401
  $ curl -X POST localhost:3000/widgets -H "Authorization: Bearer $TOKEN" -d '{"type":"signup_form",...}'
  {"widget":{"id":"1538398c-dc8a-4a09-b9af-779ccf5aee54","type":"signup_form","title":"Get 10% off your first order!",...}}  HTTP 201
  $ curl -X DELETE localhost:3000/widgets/1538398c-dc8a-4a09-b9af-779ccf5aee54 -H "Authorization: Bearer $TOKEN"
    HTTP 204
  ```
- [x] Multi-tenant isolation proven: tenant A cannot read or modify tenant B's widgets or submissions.

  **Widgets.** Tests in `tests/integration/widgets.test.ts`:

  ```
  tenant isolation: one owner can never touch another owner's widgets
    ✓ GET /widgets shows only the caller's widgets
    ✓ GET /widgets/:id on someone else's widget returns 404, not 403
    ✓ GET /widgets/:id/embed on someone else's widget returns 404, not 403
    ✓ PATCH /widgets/:id on someone else's widget returns 404, not 403
    ✓ DELETE /widgets/:id on someone else's widget returns 404, not 403
    ✓ the other owner's attempts leave the widget exactly as it was
    ✓ a missing widget and someone else's widget give the exact same answer
  validation
    ✓ POST /widgets returns 400 for an ownerId in the body
    ✓ PATCH returns 400 for an empty body or an ownerId
  ```

  These tests fail if the protection is removed: with `ownerId` taken out of the repository's `WHERE` clauses, 5 of them failed.

  **Submissions.** Tests in `tests/integration/dashboard.test.ts`. The owner dashboard is the only way to read submissions:

  ```
  every dashboard route needs a login
    ✓ GET /widgets/some-id/submissions returns 401 without a token
    ✓ GET /dashboard/stats returns 401 without a token
  tenant isolation: one owner never sees another owner's submissions
    ✓ listing someone else's widget's submissions returns 404, not 403
    ✓ someone else's widget and a missing widget give the exact same answer
    ✓ the other owner's stats never count someone else's submissions
    ✓ a cursor from my own list never opens up another owner's widget
  GET /dashboard/stats
    ✓ returns a JSON 400 for ?ownerId=someone-else
  ```

  These tests fail if the protection is removed:

  | What I broke | Result |
  |---|---|
  | no "is this my widget?" check | 3 failed |
  | that check plus the owner filter in the list query | 4 failed |
  | the owner filter in the stats queries | 1 failed |

  curl against the running server, with two owners. Bakery owns the widget and has 3 signups:

  ```
  $ curl "localhost:3077/widgets/$W/submissions?limit=2" -H "Authorization: Bearer $BAKERY_TOKEN"
  {"submissions":[{"id":"80e2aacd-...","createdAt":"2026-12-21T13:53:03.311Z","data":{"email":"lee@example.com"},"country":null,"city":null,"geoSource":null,"notificationStatus":"sent"},{"id":"01e71be8-...","data":{"email":"sam@example.com"},...}],"nextCursor":"eyJ0IjoiMjAyNi0xMi0yMVQxMzo1MzowMy4zMDBaIiwi..."}

  $ curl "localhost:3077/widgets/$W/submissions" -H "Authorization: Bearer $RIVAL_TOKEN"
  {"error":{"code":"WIDGET_NOT_FOUND","message":"Widget not found"}}  HTTP 404

  $ curl "localhost:3077/dashboard/stats?days=7" -H "Authorization: Bearer $RIVAL_TOKEN"
  {"totals":{"allTime":0,"inPeriod":0},"perWidget":[],"countries":[],"emails":{"pending":0,"sent":0,"failed":0,"skipped":0}}
  ```

  ```
  $ curl localhost:3000/widgets/1538398c-dc8a-4a09-b9af-779ccf5aee54 -H "Authorization: Bearer $RIVAL_TOKEN"
  {"error":{"code":"WIDGET_NOT_FOUND","message":"Widget not found"}}  HTTP 404
  $ curl -X DELETE localhost:3000/widgets/1538398c-dc8a-4a09-b9af-779ccf5aee54 -H "Authorization: Bearer $RIVAL_TOKEN"
  {"error":{"code":"WIDGET_NOT_FOUND","message":"Widget not found"}}  HTTP 404
  ```
- [x] Embed snippet generated per widget.

  ```
  ✓ POST /widgets creates a widget with defaults and returns its embed snippet
  ✓ GET /widgets/:id/embed returns the snippet for that widget
  ```

  ```
  $ curl localhost:3000/widgets/1538398c-dc8a-4a09-b9af-779ccf5aee54/embed -H "Authorization: Bearer $TOKEN"
  {"scriptUrl":"http://localhost:3000/widget.js?id=1538398c-dc8a-4a09-b9af-779ccf5aee54","snippet":"<script src=\"http://localhost:3000/widget.js?id=1538398c-dc8a-4a09-b9af-779ccf5aee54\" async></script>"}  HTTP 200
  ```

## Widget delivery

- [x] Public config endpoint serves a small payload with correct HTTP cache headers.

  Tests (`tests/integration/widgetDelivery.test.ts`):

  ```
  GET /widgets/:id/config (public, cached)
    ✓ returns what the widget needs to draw itself, with no login
    ✓ never includes owner data or private settings
    ✓ may be cached for 60 seconds and reused while it refreshes
    ✓ answers 304 with no body when the browser already has the current copy
    ✓ a change by the owner gives a new ETag, so the old copy is not reused
    ✓ returns a JSON 404 for an id that does not exist
    ✓ returns a JSON 404 for a junk id
    ✓ returns 404 once the owner switches the widget off, and again once it is deleted
    ✓ lets any website read it when the owner has not restricted origins
    ✓ only answers the allowed websites when the owner restricted origins
  ```

  These tests fail if the protection is removed: without the `Cache-Control` line 2 failed; sending the raw widget row instead of the allow-listed config 2 failed; without the origin check 1 failed.

  curl against the running server (the payload is 544 bytes):

  ```
  $ curl -i localhost:3077/widgets/101c4a3a-.../config -H 'Origin: http://localhost:5077'
  HTTP/1.1 200 OK
  Vary: Origin
  Access-Control-Allow-Origin: http://localhost:5077
  Cache-Control: public, max-age=60, stale-while-revalidate=300
  ETag: W/"220-UNGNgJD2Bg1Kz1eeSBp8EXF6DR8"
  {"widget":{"id":"101c4a3a-...","type":"signup_form","title":"Get 10% off <b>your</b> first order!","description":"One email a week.","buttonText":"Subscribe","fields":[...],"displayOptions":{"position":"inline","primaryColor":"#e11d48","successMessage":"Thanks! You're on the list."}},"submitPath":"/submissions/101c4a3a-..."}

  $ curl -i localhost:3077/widgets/101c4a3a-.../config -H 'If-None-Match: W/"220-UNGNgJD2Bg1Kz1eeSBp8EXF6DR8"'
  HTTP/1.1 304 Not Modified

  $ curl localhost:3077/widgets/101c4a3a-.../config -H 'Origin: https://evil.test'
  {"error":{"code":"ORIGIN_NOT_ALLOWED","message":"This website is not allowed to use this widget"}}  HTTP 403
  ```
- [x] Widget JavaScript is served as a versioned bundle (new version = new URL or cache-bust).

  Tests (`tests/unit/widgetScript.test.ts`, plus the snippet test in `widgetDelivery.test.ts`):

  ```
  widget versions
    ✓ the version is the first 12 hex characters of the code fingerprint
    ✓ the same code always gets the same version, changed code gets a new one
    ✓ the real widget is read from widget/widget.js and is valid JavaScript
  GET /widget.js (the loader the snippet points at)
    ✓ is JavaScript, cached for 5 minutes, and points to the current versioned widget
    ✓ a new release changes the loader, so websites move to the new widget without a new snippet
    ✓ answers 304 when the browser already has this loader
  GET /widget/:version/widget.js (the widget itself)
    ✓ serves the current version, cached for a year as immutable
    ✓ sends an old version to the current one (not cached), so a stale loader still works
    ✓ returns a JSON 404 for the made-up version latest
    ✓ returns a JSON 404 for the made-up version ../../etc
    ✓ returns a JSON 404 for the made-up version ABCDEF123456
    ✓ returns a JSON 404 for the made-up version 0123456789abcdef
  what the loader does on a page
    ✓ adds a box after each snippet, queues each widget, and loads the widget script once
    ✓ does nothing but warn when the snippet has no ?id=
  the embed snippet and the script behind it
    ✓ the snippet's script URL serves the loader, which points to the versioned widget
  ```

  These tests fail if the protection is removed: giving every well-formed version the one-year cache made 1 fail, and caching the loader for a year made 1 fail.

  A real release on the running server. I changed one line of CSS in `widget/widget.js` and restarted:

  ```
  $ curl -i 'localhost:3077/widget.js?id=101c4a3a-...'
  HTTP/1.1 200 OK
  Content-Type: application/javascript; charset=utf-8
  Cache-Control: public, max-age=300
  points to /widget/0422d39da677/widget.js

  $ curl -i localhost:3077/widget/0422d39da677/widget.js
  HTTP/1.1 200 OK
  Cache-Control: public, max-age=31536000, immutable

  (after the change and a restart)
  loader now points to: /widget/83a808b4665b/widget.js
  old 0422d39da677 -> 302 http://localhost:3077/widget/83a808b4665b/widget.js
  ```
- [x] The widget renders on a page served from a different origin than the API.

  `customer-site/server.js` serves a "Sweet Crumbs Bakery" page holding the exact embed snippet. The browser test starts the API on `http://127.0.0.1:<port>` and the bakery on `http://localhost:<port>`, so the host and the port both differ. It then drives a real headless Chromium through Playwright (`tests/browser/widgetRender.test.ts`):

  ```
  PASS browser tests/browser/widgetRender.test.ts
    the widget on a customer website (a different origin from the API)
      ✓ renders the form from the one-line snippet (414 ms)
      ✓ a visitor signs up: thank-you message, and one row stored for the right widget (276 ms)
      ✓ a dropped connection is retried with the same Idempotency-Key and stored once (269 ms)
      ✓ shows the server's error under the field and stores nothing for bad input (217 ms)
      ✓ a bot that fills the hidden honeypot sees a normal thank-you, but nothing is stored (236 ms)
      ✓ does not appear on a website the owner did not allow (124 ms)
    when the visitor sends too fast
      ✓ the third send in a minute shows "please wait", and the visitor can read it across origins (376 ms)

  Tests:       7 passed, 7 total
  ```

  These tests fail if the protection is removed:

  | What I broke | Result |
  |---|---|
  | `innerHTML` instead of `textContent` | 1 failed |
  | a new Idempotency-Key on every click | 1 failed |
  | no honeypot field | 2 failed |
  | no shadow DOM (the bakery's CSS hides the inputs) | 6 failed |
  | 429 without CORS headers (the page can't read it) | 1 failed |
  | config without the origin check | 1 failed |

  The suite passed 3 runs in a row.

  By hand, on the real server. The API was on `localhost:3077` and `npm run customer-site` ran on `localhost:4077`:

  ```
  page origin: http://localhost:4077
  requests to the API:
    GET /widget.js?id=f4fd36c9-1857-4e50-ab87-78ae6ec38c12
    GET /widget/83a808b4665b/widget.js
    GET /widgets/f4fd36c9-1857-4e50-ab87-78ae6ec38c12/config
    POST /submissions/f4fd36c9-1857-4e50-ab87-78ae6ec38c12
  message: Thanks! See you at the bakery.

                          data                        | country | city | geoSource | notificationStatus
  ----------------------------------------------------+---------+------+-----------+--------------------
   {"email": "riya@example.com", "firstName": "Riya"} |         |      |           | sent

  email: sent to r***@example.com subject="Thanks for signing up: Get 10% off your first order!" key=confirmation-email-6bc0d82f-...
  ```

  Country and city are empty on purpose, because a local IP is never sent to a geo provider.

## Public submission API

- [x] Cross-origin submissions work: CORS headers correct, preflight (`OPTIONS`) handled.

  Tests (`tests/integration/submissions.test.ts`):

  ```
  CORS preflight (the browser asks before sending)
    ✓ answers 204 for an allowed website, echoing its origin with the allowed method and headers
    ✓ refuses a website that is not on the allowed list (403, no CORS headers)
    ✓ allows any website when the owner left the list empty
    ✓ returns 404 for a widget that does not exist
  POST /submissions/:widgetId stores a valid submission
    ✓ returns 201 with the CORS header and stores the row linked to the right widget and owner
    ✓ refuses a POST from a website that is not allowed and stores nothing
  owner sets the allowed websites on the widget
    ✓ an owner can change the list later and it takes effect right away
  ```

  These tests fail if the protection is removed: with the allowed-list check made to always say yes, 3 of them failed.

  curl against the running server:

  ```
  $ curl -i -X OPTIONS localhost:3000/submissions/0998ad18-7a53-45a4-80a3-ce9781230212 -H 'Origin: https://sweetcrumbs.test' \
      -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: content-type,idempotency-key'
  HTTP/1.1 204 No Content
  Vary: Origin
  Access-Control-Allow-Origin: https://sweetcrumbs.test
  Access-Control-Allow-Methods: POST
  Access-Control-Allow-Headers: Content-Type,Idempotency-Key
  Access-Control-Max-Age: 600

  $ curl -i -X OPTIONS localhost:3000/submissions/0998ad18-7a53-45a4-80a3-ce9781230212 -H 'Origin: https://evil.test' -H 'Access-Control-Request-Method: POST'
  HTTP/1.1 403 Forbidden
  {"error":{"code":"ORIGIN_NOT_ALLOWED","message":"This website is not allowed to use this widget"}}

  $ curl -i -X POST localhost:3000/submissions/0998ad18-7a53-45a4-80a3-ce9781230212 -H 'Origin: https://sweetcrumbs.test' \
      -H 'Content-Type: application/json' -H 'Idempotency-Key: demo-key-0001' -d '{"data":{"email":"visitor@example.com"}}'
  HTTP/1.1 201 Created
  Access-Control-Allow-Origin: https://sweetcrumbs.test
  {"submission":{"id":"2753b64f-3010-40d5-b964-1dd09297a8ea","createdAt":"2026-12-20T17:08:32.253Z"}}
  ```
- [x] All incoming input validated; malformed and oversized payloads rejected with appropriate 4xx codes and JSON errors.

  ```
  bad input gets a clean 4xx, never a 500
    ✓ malformed JSON returns 400 MALFORMED_JSON (with CORS headers so the widget can read it)
    ✓ a body over 10 KB returns 413 PAYLOAD_TOO_LARGE and stores nothing
    ✓ a non-JSON body returns 415
    ✓ returns 400 when the required email is missing
    ✓ returns 400 when the required email is empty
    ✓ returns 400 when the email is not an email
    ✓ returns 400 when a value is not text
    ✓ returns 400 when a value is too long
    ✓ returns 400 when the phone is not a phone number
    ✓ returns 400 when a field the widget does not have is sent
    ✓ returns 400 when there is no data object
    ✓ returns 400 when data is not an object
    ✓ returns 400 when the body is a JSON array instead of an object
  Idempotency-Key: a double click or retry is stored once
    ✓ a badly formed key returns 400
  ```

  ```
  $ curl -X POST localhost:3000/submissions/0998ad18-7a53-45a4-80a3-ce9781230212 -H 'Content-Type: application/json' -d '{"data":'
  {"error":{"code":"MALFORMED_JSON","message":"Request body is not valid JSON"}} [400]
  $ curl -X POST localhost:3000/submissions/0998ad18-7a53-45a4-80a3-ce9781230212 -H 'Content-Type: application/json' --data-binary @12kb.json
  {"error":{"code":"PAYLOAD_TOO_LARGE","message":"Request body is too large"}} [413]
  $ curl -X POST localhost:3000/submissions/0998ad18-7a53-45a4-80a3-ce9781230212 -H 'Content-Type: application/json' -d '{"data":{"email":"nope","isAdmin":"yes"}}'
  {"error":{"code":"VALIDATION_ERROR","message":"Submission is invalid","details":[{"field":"data.email","message":"Must be a valid email address"},{"field":"data.isAdmin","message":"This form has no such field"}]}} [400]
  $ curl -X POST localhost:3000/submissions/does-not-exist -H 'Content-Type: application/json' -d '{"data":{"email":"a@b.co"}}'
  {"error":{"code":"WIDGET_NOT_FOUND","message":"Widget not found"}} [404]
  ```
- [x] Valid submissions stored safely, linked to the right widget and tenant.

  ```
  POST /submissions/:widgetId stores a valid submission
    ✓ returns 201 with the CORS header and stores the row linked to the right widget and owner
    ✓ trims values and treats an empty optional field as not filled in
    ✓ only returns the id and time, never the stored data or IP
    ✓ returns 404 for a widget the owner switched off
  Idempotency-Key: a double click or retry is stored once
    ✓ a repeat with the same key and data returns the same submission and stores one row
    ✓ the same data sent in a different key order still counts as a repeat
    ✓ reusing a key with different data returns 422 and stores nothing new
    ✓ two copies sent at the same instant are stored once
    ✓ the same key on two different widgets does not clash
    ✓ without a key, two sends are two rows
  visitor IP address
    ✓ ignores X-Forwarded-For by default, so a visitor cannot fake their IP
    ✓ uses X-Forwarded-For when TRUST_PROXY says one proxy sits in front
  ```

  With the "two copies at the same instant" handling switched off, that test failed: the database's unique index refused the second insert and the visitor got a 500.

  ```
  $ curl -i -X POST localhost:3000/submissions/0998ad18-7a53-45a4-80a3-ce9781230212 ... -H 'Idempotency-Key: demo-key-0001' -d '{"data":{"email":"visitor@example.com"}}'   # sent again
  HTTP/1.1 201 Created
  Idempotent-Replayed: true
  {"submission":{"id":"2753b64f-3010-40d5-b964-1dd09297a8ea","createdAt":"2026-12-20T17:08:32.253Z"}}
  $ curl -X POST localhost:3000/submissions/0998ad18-7a53-45a4-80a3-ce9781230212 ... -H 'Idempotency-Key: demo-key-0001' -d '{"data":{"email":"other@example.com"}}'
  {"error":{"code":"IDEMPOTENCY_KEY_REUSED","message":"This Idempotency-Key was already used with different data"}} [422]

  $ psql -c 'select s.id, s.data, s."ipAddress", s."idempotencyKey", w."ownerId" is not null as has_owner from "Submission" s join "Widget" w ...'
                    id                  |               data               | ipAddress | idempotencyKey | has_owner
  --------------------------------------+----------------------------------+-----------+----------------+-----------
   2753b64f-3010-40d5-b964-1dd09297a8ea | {"email": "visitor@example.com"} | 127.0.0.1 | demo-key-0001  | t
  (1 row)
  ```

## Abuse protection

- [x] Rate limiting per IP and/or per widget returns 429 under a burst, and the API keeps serving legitimate traffic.

  Tests (`tests/integration/abuse.test.ts`, limits lowered to 3 per IP and 5 per widget so the burst is quick):

  ```
  rate limit per visitor IP
    ✓ lets 3 through, then answers 429 with Retry-After and stores nothing more
    ✓ the 429 carries CORS headers, so the widget on the page can read it and show a message
    ✓ keeps serving everyone else while one IP is blocked
    ✓ counts bad requests too, so junk can not be sent without limit
    ✓ counts sends to unknown widgets too (the limit runs before the database lookup)
    ✓ does not count the browser preflight (OPTIONS)
    ✓ does not rate limit owner routes
  rate limit per widget
    ✓ stops a flood spread over many IPs at 5 per minute, without blocking other widgets
  ```

  These tests fail if the protection is removed: without the per-IP limiter 6 failed, without the per-widget limiter 1 failed.

  curl against the running server with the default limit (10 per IP per minute):

  ```
  $ for i in $(seq 1 12); do curl -s -o /dev/null -w '%{http_code} ' -X POST localhost:3000/submissions/62cf5028-5937-4c2e-91f1-dd8e0067ef40 \
      -H 'Content-Type: application/json' -d '{"data":{"email":"visitor'$i'@example.com"}}'; done
  201 201 201 201 201 201 201 201 201 201 429 429

  $ curl -i -X POST localhost:3000/submissions/62cf5028-5937-4c2e-91f1-dd8e0067ef40 -H 'Content-Type: application/json' -d '{"data":{"email":"visitor@example.com"}}'
  HTTP/1.1 429 Too Many Requests
  RateLimit: "per-ip"; r=0; t=60
  RateLimit-Policy: "per-ip"; q=10; w=60; pk=:MTJjYTE3YjQ5YWYy:
  Retry-After: 60
  {"error":{"code":"RATE_LIMITED","message":"Too many submissions from your network. Please wait a minute and try again."}}

  # while that IP is blocked, the API keeps serving:
  $ curl localhost:3000/health
  {"status":"ok","database":"up"} [200]
  $ curl localhost:3000/widgets -H "Authorization: Bearer $TOKEN"
  GET /widgets [200]

  $ psql -c "select count(*) from \"Submission\" where \"widgetId\"='62cf5028-5937-4c2e-91f1-dd8e0067ef40'"
  10
  ```
- [x] At least one spam-prevention technique (honeypot field, token, or heuristic) demonstrably blocks a spam submission.

  ```
  honeypot
    ✓ a filled honeypot gets a normal-looking 201 but nothing is stored
    ✓ looks exactly like a real success: same status, same keys, same CORS header
    ✓ a bot that also sends bad data still gets 201, so it learns nothing
    ✓ logs one line with the widget id and none of the submitted data
    ✓ an empty honeypot (a real visitor) is stored normally, without the hidden field
    ✓ honeypot sends still count toward the rate limit
    ✓ an owner can not create a real field with the honeypot name
  ```

  With the honeypot check removed, 5 of these failed.

  ```
  $ curl -X POST localhost:3000/submissions/62cf5028-5937-4c2e-91f1-dd8e0067ef40 -H 'Content-Type: application/json' \
      -d '{"data":{"email":"bot@spam.example","_hp":"http://cheap-pills.example"}}'
  {"submission":{"id":"c08d0640-376b-40b0-b91f-e2ad87823dc0","createdAt":"2026-12-20T17:19:26.301Z"}} [201]
  $ curl -X POST localhost:3000/submissions/62cf5028-5937-4c2e-91f1-dd8e0067ef40 -H 'Content-Type: application/json' \
      -d '{"data":{"email":"real@example.com","_hp":""}}'
  {"submission":{"id":"d1a09219-d93d-4f35-94c1-ad094a279751","createdAt":"2026-12-20T17:19:26.314Z"}} [201]

  $ psql -c "select data from \"Submission\" where data->>'email' in ('bot@spam.example','real@example.com')"
  {"email": "real@example.com"}
  ```

  Server log line:

  ```
  [spam] honeypot triggered widget=62cf5028-5937-4c2e-91f1-dd8e0067ef40
  ```

## Enrichment & safe side effects

- [x] IP→geo enrichment uses a provider fallback chain: provider A down → provider B answers → submission enriched.

  Provider A is ip-api.com, provider B is ipapi.co. Tests use two fake providers (no network): one that answers and one that can be switched "down" or "hang".

  Integration tests through `POST /submissions/:widgetId` (`tests/integration/geo.test.ts`):

  ```
  geo enrichment on a real submission
    ✓ provider A answers -> the submission is enriched by A
    ✓ provider A down -> provider B answers -> the submission is enriched by B
    ✓ provider A too slow -> provider B answers
    ✓ a repeat with the same Idempotency-Key does not look the IP up again
    ✓ honeypot hits and invalid submissions never cost a geo lookup
    ✓ a local visitor IP is stored without asking any provider
  ```

  The "A down" test checks the stored row: `country: 'India', city: 'Jaipur (from B)', geoSource: 'ipapi.co'`, and the log line `geo: ip-api.com failed (connect ECONNREFUSED), trying ipapi.co`.

  Unit tests for the chain and the two real adapters (`tests/unit/geoChain.test.ts`, `tests/unit/geoProviders.test.ts`):

  ```
  geo fallback chain
    ✓ uses provider A when it answers, and never asks B
    ✓ A down -> B answers -> enriched by B, with a log line
    ✓ A too slow -> gives up after the timeout and B answers
    ✓ a provider that ignores the abort signal still times out
    ✓ a provider that throws synchronously is treated as down
    ✓ after A fails, skips it during the cool-down and asks it again afterwards
    ✓ never puts the visitor IP in the log
  ip-api.com adapter (provider A)
    ✓ reads country and city from a success answer
    ✓ throws on a "fail" answer, so the chain moves on
    ✓ throws when over its rate limit
  ipapi.co adapter (provider B)
    ✓ reads country_name and city
    ✓ throws on an error answer
    ✓ throws on a server error
  ```

  With the fallback removed (stop after the first failure), 8 tests failed.
- [x] All providers down → submission still succeeds (without geo). Degrade, never fail.

  ```
  geo enrichment on a real submission
    ✓ all providers down -> the submission still succeeds and is stored without a location
  geo fallback chain
    ✓ all providers down -> resolves with nulls, never throws
  ```

  With the chain changed to throw when nobody answers, that integration test got a 500 instead of 201.

  Real server, where both providers really were unreachable (the build machine's network blocks them), with `TRUST_PROXY=1` so the test IP is used:

  ```
  $ curl -X POST localhost:3000/submissions/a792daff-cfa9-42b9-8eef-9b7dbd5561e3 -H 'Content-Type: application/json' \
      -H 'X-Forwarded-For: 81.2.69.142' -d '{"data":{"email":"visitor3@example.com"}}'
  {"submission":{"id":"b5cf5696-d8d3-494d-96cb-3190c346c834","createdAt":"2026-12-20T17:32:02.466Z"}} [201] in 0.070090s
  ```

  Server log:

  ```
  geo: ip-api.com failed (fetch failed: ENOTFOUND), trying ipapi.co
  geo: ipapi.co failed (fetch failed: ENOTFOUND), saving without a location
  ```

  A second send right after skipped both providers (cool-down) and answered in 0.004 s:

  ```
  geo: skipping ip-api.com (failed recently), trying ipapi.co
  geo: skipping ipapi.co (failed recently), saving without a location
  ```

  ```
          email         |  ipAddress  | country | city | geoSource
  ----------------------+-------------+---------+------+-----------
   visitor1@example.com | 81.2.69.142 |         |      |
   visitor2@example.com | 81.2.69.142 |         |      |
  ```
- [x] A failing confirmation email / webhook does not prevent the submission from being stored.

  The email is a background job: the submission and its job row are saved together, the visitor gets 201 straight away, and a worker sends the email later with retries (10 s, 60 s, then give up after 3 tries). Only `notificationStatus` ever changes.

  Tests (`tests/integration/jobs.test.ts`):

  ```
  saving a submission queues its email
    ✓ stores the submission with notificationStatus pending and one pending job, before any email is sent
    ✓ a repeat with the same Idempotency-Key does not queue a second email
    ✓ honeypot hits and invalid submissions queue nothing
  the worker sends the email
    ✓ sends to the address from the form and marks the submission sent
    ✓ a form without an email field is marked skipped and nothing is sent
  a failing email never affects the submission
    ✓ email down: the submission is stored (201) and the job is retried later, 10 s first
    ✓ a job that is not due yet is left alone
    ✓ after 3 failed tries it gives up: job failed, notificationStatus failed, submission still there
    ✓ email comes back: fails once, then is sent on the retry
    ✓ a bug in one job does not stop the others in the same pass
  several workers
    ✓ four workers running at the same time never send the same email twice (SKIP LOCKED)
    ✓ a job left "running" by a crashed worker is picked up again after the lock goes stale
    ✓ a job another worker claimed a moment ago is left alone
  ```

  These tests fail if the protection is removed: without `FOR UPDATE SKIP LOCKED`, the four-worker test failed in 3 of 3 runs (jobs ran twice). Without the "give up" status update, 1 test failed.

  Every try of the same email carries the same idempotency key, so a provider that supports keys can drop a duplicate send after a crash:

  ```
    ✓ every try of the same email carries the same idempotency key (the job id), so a provider can drop duplicates
  ```

  With the key changed to include the attempt number, that test failed.

  Real server with `EMAIL_MODE=fail` (every send fails):

  ```
  $ curl -X POST localhost:3000/submissions/a4a8d1a1-cef5-4a22-aa93-895e6b8e0a96 -H 'Content-Type: application/json' -d '{"data":{"email":"visitor@example.com"}}'
  {"submission":{"id":"e6d4fb46-6934-4f7d-b4ae-de3ac2cb074f","createdAt":"2026-12-21T05:34:39.074Z"}} [201] in 0.014422s
  ```

  Server log:

  ```
  job 94071457-ba5b-4253-9e01-0f5122706bcd confirmation_email: failed (attempt 1/3): email provider unavailable (EMAIL_MODE=fail); retrying in 10s
  job 94071457-ba5b-4253-9e01-0f5122706bcd confirmation_email: failed (attempt 2/3): email provider unavailable (EMAIL_MODE=fail); retrying in 60s
  job 94071457-ba5b-4253-9e01-0f5122706bcd confirmation_email: failed (attempt 3/3): email provider unavailable (EMAIL_MODE=fail); giving up
  ```

  The submission is still stored after all three failures:

  ```
          email        | notificationStatus |  job   | attempts |                  lastError
  ---------------------+--------------------+--------+----------+----------------------------------------------
   visitor@example.com | failed             | failed |        3 | email provider unavailable (EMAIL_MODE=fail)
  ```

  With the default `EMAIL_MODE=console`, the next submission was sent on the first try:

  ```
  email: sent to r***@example.com subject="Thanks for signing up: Get 10% off"
  job 588f21b5-b2c4-4483-a3a5-ca66d9f3de4b confirmation_email: done (attempt 1/3)

          email        | notificationStatus |  job   | attempts
  ---------------------+--------------------+--------+----------
   visitor@example.com | failed             | failed |        3
   riya@example.com    | sent               | done   |        1
  ```

## Tests & documentation

- [x] Automated tests cover: CORS preflight, invalid payload, oversized payload, rate limiting, spam control, provider fallback, and successful widget rendering.

  `npm test` runs 260 tests in three Jest projects: unit, integration (real Postgres test database) and browser (real headless Chromium). One example per item:

  | Item | Test |
  |---|---|
  | CORS preflight | `submissions.test.ts` › answers 204 for an allowed website, echoing its origin with the allowed method and headers |
  | Invalid payload | `submissions.test.ts` › returns 400 when the email is not an email (and 11 more 400 cases) |
  | Oversized payload | `submissions.test.ts` › a body over 10 KB returns 413 PAYLOAD_TOO_LARGE and stores nothing |
  | Rate limiting | `abuse.test.ts` › lets 3 through, then answers 429 with Retry-After and stores nothing more |
  | Spam control | `abuse.test.ts` › a filled honeypot gets a normal-looking 201 but nothing is stored |
  | Provider fallback | `geo.test.ts` › provider A down -> provider B answers -> the submission is enriched by B |
  | Widget rendering | `widgetRender.test.ts` › renders the form from the one-line snippet |

  ```
  Test Suites: 16 passed, 16 total
  Tests:       260 passed, 260 total
  Ran all test suites in 3 projects.
  ```
- [x] README with architecture diagram, setup instructions, and API documentation; the five submission-pack files present.

  The pack files, all in the repo root (`.env` itself is git-ignored and not committed):

  ```
  $ ls README.md capstone.yaml EVIDENCE.md BUILDLOG.md .env.example LICENSE
  .env.example  BUILDLOG.md  EVIDENCE.md  LICENSE  README.md  capstone.yaml
  $ head -3 LICENSE
  MIT License

  Copyright (c) 2026 Amiya Singh
  $ git ls-files | grep -c '^\.env$'
  0
  ```

  README sections: `Architecture` (a Mermaid diagram of the three paths, the layers and the outside systems, plus the life of one submission and how the widget reaches a website), `Run it` (Docker, seed, a two-minute tour), `Local development`, `Tests`, `API` (every route with its status codes), `Known limitations`, `Project layout`. `capstone.yaml` has `run`, `seed`, `test`, `base_url` and 7 endpoints.

  The README was checked by following it on a fresh clone with an empty database (ports 3077/4077 instead of 3000/4000, and the API started with `node dist/server.js`, which is what the Docker image runs). Seed, then each step of the tour:

  ```
  $ curl http://localhost:3077/health
  {"status":"ok","database":"up"}
  $ node dist/seed/run.js
  Seeded Sweet Crumbs Bakery: 2 widgets, 12 submissions.
    Log in:      demo@sweetcrumbs.test / sweetcrumbs-demo-1
    Newsletter:  978a1415-...  (only accepts http://localhost:4077)
  # 1. bakery page in headless Chromium, signed up as tour.visitor@example.com
  submissions calls: POST 201
  email: sent to t***@example.com subject="Thanks for signing up: Fresh bakes newsletter" key=confirmation-email-130e84a8-...
  # 3. GET /dashboard/stats?days=7 with the demo token (fields trimmed)
  {"totals":{"allTime":13,"inPeriod":13},"perWidget":[["Fresh bakes newsletter",9],["Order a custom cake",4]],
   "countries":[{"country":"India","count":5},{"country":null,"count":4},...],"emails":{"pending":0,"sent":11,"failed":2,"skipped":0}}
  # 4. try to break it
  broken body: 400
  20 KB body: 413
  201 201 201 201 201 201 201 429 429 429 429
  no token: 401
  {"error":{"code":"WIDGET_NOT_FOUND","message":"Widget not found"}} 404     <- another owner's token
  ```

  The seed's own tests (`tests/integration/seed.test.ts`):

  ```
  Demo seed
    ✓ creates a demo owner who can log in with the printed password
    ✓ creates two valid widgets the owner sees through the API, newest first
    ✓ gives the dashboard real numbers: 12 submissions, unknown locations, and email results
    ✓ lets the bakery page load the newsletter widget, but not another website
    ✓ can be run twice: same data again, not doubled
    ✓ never touches another owner's data
  ```

  `docker compose up --build` itself couldn't run on the build machine (no Docker daemon), so the compose file was only checked there with `docker compose config` (valid), and the steps it runs (migrate, `node dist/server.js`, `node dist/seed/run.js`) were each run directly above. It has since run for real on my laptop: see "Full run-through with Docker on my laptop" at the end of this file.

## Acceptance probes (brief § 12), rehearsed

Not Definition-of-Done boxes, but the evaluator runs them, so here is each one against the running API. This is the [DEMO.md](DEMO.md) script, run end to end without Docker on the build machine. The API was restarted by hand with each switch (the Docker version is `docker compose up -d api`). The two geo services were local stand-ins answering in their real formats, because the build machine can't reach the internet; the real provider code made the calls. `GEO_DEMO_PUBLIC_IP` was set, because every visitor in a rehearsal is local. I ran the script five times; the first run caught two mistakes in my rehearsal script (see BUILDLOG), the other four gave the same results. Everything below is from one run, the last.

```
== 1: create a widget, get the snippet
"<script src=\"http://localhost:3000/widget.js?id=9ea0ed3a-...\" async></script>"
== 2+3 (probe 1): sign up on the bakery page (localhost:4000) in headless Chromium, then the dashboard
browser: POST 201, page says "Thanks! You're on the list."
  "country": "India", "city": "Jaipur", "geoSource": "ip-api.com", "notificationStatus": "sent"
== 4 (probes 2, 3, 6)
{"error":{"code":"VALIDATION_ERROR","message":"Submission is invalid","details":[{"field":"data.email","message":"Must be a valid email address"}]}} [400]
{"error":{"code":"MALFORMED_JSON","message":"Request body is not valid JSON"}} [400]
{"error":{"code":"PAYLOAD_TOO_LARGE","message":"Request body is too large"}} [413]
HTTP/1.1 403 Forbidden                      <- preflight from https://evil.example, no access-control-allow-origin
{"submission":{"id":"05fe55fd-...","createdAt":"..."}} [201]     <- honeypot filled: looks real, nothing stored
201 201 201 201 201 429 429 429 429 429 429 429                  <- burst (the requests above count too)
{"status":"ok","database":"up"}                                  <- right after: the API still serves
200                                                              <- owner route
{"submission":{"id":"4480aa76-...","createdAt":"..."}} [201]     <- a different visitor IP (the machine's network address)
== 5 (probe 4)
api up (GEO_PROVIDERS_DOWN=ip-api.com)
browser: POST 201, page says "Thanks! You're on the list."
  "country": "India", "city": "Jaipur", "geoSource": "ipapi.co"
api up (GEO_PROVIDERS_DOWN=ip-api.com,ipapi.co)
browser: POST 201, page says "Thanks! You're on the list."
  "country": null, "geoSource": null
== 6 (probe 5)
api up (EMAIL_MODE=fail)
browser: POST 201, page says "Thanks! You're on the list."
  "notificationStatus": "pending"
```

The API log from the same run:

```
demo: local visitor IPs are geo-located as GEO_DEMO_PUBLIC_IP
email: sent to y***@example.com subject="Thanks for signing up: Get 10% off your first order!" key=confirmation-email-<id>
job <id> confirmation_email: done (attempt 1/3)
[spam] honeypot triggered widget=<id>
demo: geo provider(s) switched off by GEO_PROVIDERS_DOWN: ip-api.com
geo: ip-api.com failed (switched off by GEO_PROVIDERS_DOWN), trying ipapi.co
demo: geo provider(s) switched off by GEO_PROVIDERS_DOWN: ip-api.com, ipapi.co
geo: ip-api.com failed (switched off by GEO_PROVIDERS_DOWN), trying ipapi.co
geo: ipapi.co failed (switched off by GEO_PROVIDERS_DOWN), saving without a location
demo: EMAIL_MODE=fail, every confirmation email will fail
job <id> confirmation_email: failed (attempt 1/3): email provider unavailable (EMAIL_MODE=fail); retrying in 10s   (x9)
```

Nine jobs failed, not one: the script restarts the API within a second or two of each step, faster than the worker's 2-second poll, so the emails from the step 4 burst were still waiting and all ran into the failing sender in step 6. Nothing was lost: they stay in the job table across restarts and retry after 10 s and 60 s. At a person's pace, step 4's emails are sent long before step 6.

The switches have their own tests (`tests/integration/geo.test.ts`, `tests/unit/geoChain.test.ts`, `tests/unit/env.test.ts`):

```
demo switches on a real submission
  ✓ a local visitor is located through GEO_DEMO_PUBLIC_IP, but their real IP is what is stored
  ✓ GEO_PROVIDERS_DOWN=ip-api.com -> provider B enriches the submission
  ✓ both switched off -> stored anyway, without a location
GEO_DEMO_PUBLIC_IP (local demos)
  ✓ looks up the demo IP when the visitor is on a local address (Docker, localhost)
  ✓ never replaces a real public visitor IP
  ✓ is off when not set: local visitors get no location and cost no lookup
geo settings
  ✓ have no demo switches on by default
  ✓ read GEO_PROVIDERS_DOWN as a list of known provider names
  ✓ refuse a provider name with a typo, so a demo switch can never silently do nothing
  ✓ refuse a local address as GEO_DEMO_PUBLIC_IP
```

Full suite after this piece: `Test Suites: 16 passed, 16 total` / `Tests: 272 passed, 272 total`.

## Full run-through with Docker on my laptop

The rehearsal above ran without Docker. This is the real thing: a fresh clone on my MacBook, `docker compose up --build -d`, the seed run with `docker compose exec api node dist/seed/run.js`, then every step of [DEMO.md](DEMO.md), 1 to 7, with the real ip-api.com and ipapi.co. The run first hit four snags on the laptop (port 5432 and port 4000 already in use, a stray `%` in `GEO_DEMO_PUBLIC_IP`, and zsh refusing `#` comments). The fixes are in the BUILDLOG. After them, every step gave the answer DEMO.md promises. This is step 7, the closing dashboard call:

```
$ curl -s "$API/dashboard/stats?days=7" -H "$AUTH" | j '{totals: d.totals, countries: d.countries, emails: d.emails}'
{
  "totals": {
    "allTime": 22,
    "inPeriod": 22
  },
  "countries": [
    { "country": "India", "count": 15 },
    { "country": null, "count": 3 },
    { "country": "Germany", "count": 2 },
    { "country": "United Kingdom", "count": 1 },
    { "country": "United States", "count": 1 }
  ],
  "emails": {
    "pending": 0,
    "sent": 20,
    "failed": 2,
    "skipped": 0
  }
}
```

How it adds up:

- The seed makes 12 submissions: 5 India, 2 Germany, 1 United Kingdom, 1 United States and 3 with no location, with 10 emails sent and 2 failed.
- My run added the other 10. All 10 got a real location (India, from `GEO_DEMO_PUBLIC_IP`), and none has a null country, because I skipped the optional "both providers down" part of step 5.
- All 10 of my emails ended up `sent`, including the one from step 6, where `EMAIL_MODE=fail` made the first try fail. Step 7 restarts the API with every switch off, and the job's next retry went through. Nothing was lost.
- The 2 failed emails are the seed's own.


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
- [ ] Multi-tenant isolation proven: tenant A cannot read or modify tenant B's widgets or submissions.

  **Widgets: proven.** Submissions: comes with the dashboard API.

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

- [ ] Public config endpoint serves a small payload with correct HTTP cache headers.
- [ ] Widget JavaScript is served as a versioned bundle (new version = new URL or cache-bust).
- [ ] The widget renders on a page served from a different origin than the API.

## Public submission API

- [ ] Cross-origin submissions work: CORS headers correct, preflight (`OPTIONS`) handled.
- [ ] All incoming input validated; malformed and oversized payloads rejected with appropriate 4xx codes and JSON errors.
- [ ] Valid submissions stored safely, linked to the right widget and tenant.

## Abuse protection

- [ ] Rate limiting per IP and/or per widget returns 429 under a burst, and the API keeps serving legitimate traffic.
- [ ] At least one spam-prevention technique (honeypot field, token, or heuristic) demonstrably blocks a spam submission.

## Enrichment & safe side effects

- [ ] IP→geo enrichment uses a provider fallback chain: provider A down → provider B answers → submission enriched.
- [ ] All providers down → submission still succeeds (without geo). Degrade, never fail.
- [ ] A failing confirmation email / webhook does not prevent the submission from being stored.

## Tests & documentation

- [ ] Automated tests cover: CORS preflight, invalid payload, oversized payload, rate limiting, spam control, provider fallback, and successful widget rendering.
- [ ] README with architecture diagram, setup instructions, and API documentation; the five submission-pack files present.

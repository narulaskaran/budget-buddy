---
id: 6
title: 'API skeleton, access rules, OpenAPI contract and typed client'
state: merged
depends: [1, 4]
builder: grok-4.7
verifier: gemini-4-neon
commit: 81bcdf40fa537cc2530ffb465d2896a422fdd6ae
---

## Acceptance

- Area: `apps/server`, `openapi/`, the `check:release` steps for access rules, and `e2e/support` for the workaround below
- The SPEC 4.1 access rules pass against the running container, tested from another container and from another host address: allowed and refused `Host` values, `Origin` on writes (missing, `null`, wrong scheme, host or port), no CORS headers, no framing, best-effort refusal of public peers, a clear warning when bound to `0.0.0.0`
- Access checks are one middleware seam that covers every route, static files included. A route added later is covered without doing anything, and a test proves it. `/mcp` has its own place in the seam and answers 404 for now
- No GET changes anything
- `openapi/openapi.json` is generated from the routes. A gate fails when it is out of date
- A typed client for the web app comes from the same contract, with TanStack Query set up around it
- One error shape for the whole API, with plain-language messages. Validation errors name the field. An unexpected error logs the detail and returns none of it. Bodies have a size limit
- Routes in this item: `/healthz`, app status (version, data mode, whether Plaid keys and the secret key are set, never their values), accounts, and category groups with categories. They read the real database, page with a cursor where lists can grow, and money is integer cents throughout
- A database connection and "today" are passed in, so tests can set both
- The server returns the web app for its client routes, so reloading `/budgets` works, while unknown API and asset paths still give 404. The workaround in `e2e/support/app.ts` is removed
- No response or log contains a token, key or secret, checked with planted values

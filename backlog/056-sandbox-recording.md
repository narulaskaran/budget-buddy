---
id: 56
title: "Record Plaid's Sandbox from one login"
state: active
depends: [55]
builder:
verifier:
commit:
---

## Acceptance

- `pnpm plaid:sandbox` passes against Plaid's Sandbox and records the answers of one login only, so the ordinary tests can replay them
- The first recording is included, with no key, token or item ID in it
- The live tests still refuse any host but Sandbox, and check everything they did before

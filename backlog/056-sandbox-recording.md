---
id: 56
title: "Record Plaid's Sandbox from one login"
state: merged
depends: [55]
builder: claude-opus-5-6
verifier: gemini-4-neon
commit: 69bc2ae9b06d3ead5c7e5d458100e0b2e7745a25
---

## Acceptance

- `pnpm plaid:sandbox` passes against Plaid's Sandbox and records the answers of one login only, so the ordinary tests can replay them
- The first recording is included, with no key, token or item ID in it
- The live tests still refuse any host but Sandbox, and check everything they did before

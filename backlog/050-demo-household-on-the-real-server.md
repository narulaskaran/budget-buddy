---
id: 50
title: 'Demo household on the real server'
state: merged
depends: [8]
builder: claude-sonnet-5-6
verifier: gemini-4-neon
commit: 931cebc25c00211ce678045c25b7910da70be845
---

## Acceptance

- `DATA_MODE=demo`, or one call from the first-run screen, gives a server with 24 months of the mock household in its own database file, synced through the real sync, with starter categories, budgets and recurring bills. Real data is never touched, and the status route says which one is in use
- The mock's seed and start date are stored, so a restart on a later day carries on from the same data and new transactions arrive over time
- Ready in under 5 seconds from an empty folder, and the health check waits for it
- A test helper gives Playwright a fresh demo server with a fixed date in under a second, for example by copying a prepared file. All screen items use it
- The release gate starts the container in demo mode and checks one known total

---
id: 70
title: "Count expected bills and paybacks in each category's budget"
state: merged
depends: [69]
builder: claude-opus-5-6
verifier: none
commit: c59dadd9da91fb0204954bebcc6a6d21a15dbf86
---

## Acceptance

- A category's budget counts what is still expected in it this month, the same way Free to Spend does: a bill to come takes from what is left, an expected payback gives back
- A category that is only over until an expected payback arrives is not shown as over, and says how much is expected back. One with a bill to come says how much
- Money actually spent is still shown as it is. Rollover and past months count only what happened
- Budgets under pressure leaves out a category that only its bills have filled, unless it is over
- The Budgets API, the overview and the MCP tool agree
- On the pace chart, today's label and the pace's label never cover each other

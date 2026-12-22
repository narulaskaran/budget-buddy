---
id: 32
title: 'Performance and visual polish'
state: ready
depends: [30]
builder:
verifier:
commit:
---

## Acceptance

- `monthSummary` on 100,000 transactions with many refunds at one merchant takes about 700 ms; bring it under 500 ms

_The orchestrator writes the rest of these from SPEC.md before dispatch._

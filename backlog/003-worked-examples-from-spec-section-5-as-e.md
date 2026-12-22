---
id: 3
title: 'Worked examples from SPEC section 5 as executable fixtures, then the pure money logic that passes them'
state: ready
depends: []
builder:
verifier:
commit:
---

## Acceptance

- Every worked example in SPEC section 5 is a named fixture that passes to the cent
- Property tests: splits and spreads conserve the total; transfers and income never change net spend; no result depends on input order
- Pure functions only: no I/O, no clock reads, no database

---
id: 3
title: 'Worked examples from SPEC section 5 as executable fixtures, then the pure money logic that passes them'
state: merged
depends: []
builder: claude-sonnet-5-6
verifier: gpt-6.3-astra, grok-4.7
commit: 83e8ae89ad20e6a326e4f0724a98add68889091c
---

## Acceptance

- Every worked example in SPEC section 5 is a named fixture that passes to the cent
- Property tests: splits and spreads conserve the total; transfers and income never change net spend; no result depends on input order
- Pure functions only: no I/O, no clock reads, no database
- Area: `packages/domain` only. No root files or lockfile
- Expected values are worked out by hand and stored as plain data that item 5 can reuse, not computed by the code under test
- Covers: cents and Plaid sign conversion, typing with transfer pairing and refunds, splits, spreading, exclusions, net spend, budgets, rollover, Free to Spend, pace, no-budget mode, pending-to-posted matching, net worth
- The date is a parameter. Recurring matches and rule results are inputs, not computed here
- Matching is deterministic whatever the input order
- Spec ambiguities are listed in the report with a numeric example and resolved conservatively

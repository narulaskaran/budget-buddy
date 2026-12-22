---
id: 36
title: 'Close the test gaps the mutation check found in the money logic'
state: merged
depends: [5, 37]
builder: composer-2.5
verifier: claude-opus-5-6
commit: 534b133c3714acaf017c451fc6a6042910351b16
---

## Acceptance

- Area: `packages/domain/test` and its fixtures. The rules in `packages/domain/src` don't change, unless a new test finds a bug: then the bug is fixed and reported
- Only the known gaps below are in scope. Other surviving changes are left alone unless one could change a total, and need no explanation
- Known gaps, each confirmed by hand: several equal transfers on one day (every one must pair, not only the first), several inflow accounts at the same amount, whether each ledger line is marked unanswered, a budget missing for one month, the exact-sum fallback for very large amounts, a pending or posted amount of zero, and dates across century years
- Pairing is tested for completeness, not only for legal pairs: no two rows are left that could still pair
- `check:fast` stays under 10 seconds

---
id: 5
title: '`v_ledger_lines` and transaction typing against the same fixtures'
state: ready
depends: [3, 4]
builder:
verifier:
commit:
---

## Acceptance

- The view and the domain code agree on every fixture and on random ledgers
- No surface can count a split parent and its children

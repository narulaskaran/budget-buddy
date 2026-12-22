---
id: 5
title: '`v_ledger_lines` and transaction typing against the same fixtures'
state: merged
depends: [3, 4]
builder: grok-4.7
verifier: gemini-4-neon
commit: e355dafd2f843cd314984395c02252bb1a7b60ef
---

## Acceptance

- Area: `packages/db` and, only where a rule must be shared, `packages/domain`. A new migration; earlier ones are never edited
- `v_ledger_lines` is a SQL view that gives exactly the lines `ledgerLines` gives: children or the unsplit parent, never both; spreading; voided and deleted rows dropped; uncategorised and excluded rows kept and marked; `budget_date` and `cash_date`; other currencies marked so totals can leave them out
- The view carries what every later screen filters on: transaction, split, account, category, group, type, merchant, pending, excluded, and whether the line is matched to a recurring bill
- One function reads facts from the database, runs the domain typing, and saves type, transfer pairs, refund links and review flags in the caller's transaction. It writes only rows that changed, never touches a user's choice, and running it twice changes nothing
- After a small change it re-types only what that change can affect, and gives the same result as typing everything from scratch. Random sequences of adds, edits, removals and undo prove it
- Month totals from SQL equal `monthSummary` on every fixture in SPEC section 5 and on random ledgers with splits, spreads, refunds, exclusions and transfers
- No surface can count a split parent and its children
- With 100,000 transactions, one month's lines and category totals take under 50 ms, re-typing after a 100-row sync under 200 ms, and typing everything under 5 seconds. A script reports the timings and the query plans show no full scan where an index should serve

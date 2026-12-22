---
id: 14
title: 'Categories and budgets API'
state: merged
depends: [5, 6]
builder: grok-4.7
verifier: claude-opus-5-6
commit: ce76dbf2c8784787ca7f0e0d6cad3ae20ad5db54
---

## Acceptance

- Follows "Adding a route" in the server README. Writes go through the audit log as one undoable batch, and re-type what they change in the same transaction
- Area: `apps/server` routes and `packages/db` queries for groups, categories, budgets and the month summary
- A new database starts with a sensible set of groups and categories built from Plaid's taxonomy, with friendly names, an emoji and a colour each. New Plaid categories map to one of them, and an unknown one stays uncategorised
- Add, rename, reorder, recolour, exclude and merge categories and groups. Merging moves transactions, splits, rules, budgets, recurring bills and Plaid mappings, never loses a budgeted amount, and can be undone. A category in use can't be deleted without choosing where its transactions go
- Budgets: "this month only" and "from now on", rollover on, off and reset per category, and an off switch for budgeting as a whole that keeps the amounts
- The month summary route returns everything Overview and Budgets need for a month: Free to Spend, pace, per category budget, spent, rollover in, recurring paid and expected, unbudgeted spending and unanswered transfers. It equals the domain's `monthSummary` on every fixture and on random ledgers
- With no budgets it returns the average-based comparison instead, as in SPEC section 5
- A copy-forward suggestion: amounts based on the last three complete months, never applied by itself
- With 100,000 transactions and 60 categories, a month summary takes under 100 ms, also for a month five years after a rollover start

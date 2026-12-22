---
id: 11
title: 'Transactions API'
state: merged
depends: [5, 6, 35]
builder: grok-4.7
verifier: claude-opus-5-6
commit: 4e10dfa5542ee2a74c411bb905504e4e53498d65
---

## Acceptance

- Follows "Adding a route" in the server README. Writes go through the audit log as one undoable batch, and re-type what they change in the same transaction
- Area: `apps/server` routes and `packages/db` queries for transactions, tags and the review queue
- List with a cursor, date descending then ID: search, date range, accounts, categories, groups, tags, amount range, type, pending, excluded, needs review, uncategorised. Every filter also works as `NOT`, and they combine with AND
- Filters are one shared, validated structure with a stable text form for URLs. Items 22, 25 and 28 reuse it
- Live totals for the same filters: count, money in, money out, net, and net spending, from `v_ledger_lines`. Splits and spreading count as SPEC section 5 says, and never twice
- One transaction in full: splits, tags, notes, pair, refund link, recurring match, bank description, who set the category, and its history of changes
- Edit category, merchant name, notes, tags, type, excluded and reviewed. Bulk edit by a list of IDs or by a filter, with a count shown first, and refused when the count has changed since
- The user's choice always wins and is recorded as the user's. Clearing it gives the row back to the rules and the bank
- Bank amounts, dates and descriptions can't be changed through any route
- Splits: set, change and remove, must sum to the parent. Spreading over 1, 3, 6 or 12 months
- Review queue: why each row is there, likely categories in order of likelihood from the owner's own history, and answers for "own account or spending?" that can be remembered for next time. A remembered answer is stored as a rule for item 18
- Undo by batch, reporting what it skipped and why
- With 100,000 transactions, search and list take under 50 ms, totals under 100 ms, and a bulk edit of 1,000 rows under a second. Query plans show the indexes in use

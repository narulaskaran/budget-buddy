---
id: 53
title: 'After a sync: bank categories, rules, bills and types in one step'
state: merged
depends: [8, 16, 18, 50]
builder: gemini-4-neon
verifier: claude-opus-5-6
commit: 4dfbe3d93486d989183c41069b2cdeeb30e06aff
---

## Acceptance

- Each sync, live or demo, ends in the same transaction with: bank category to our category, rules, recurring bills, then types. The order is in one function
- A category set by the user or a rule is never replaced by the bank's. A changed bank category moves only rows that still have the bank's
- Deleting or merging a category, or changing a mapping, does the same for new rows
- The demo no longer fills in categories itself and shows confirmed bills
- A changed description from the bank is saved
- A replayed sync changes nothing. 100 new rows among 100,000 take under 500 ms
- A detected bill gets the category of its charges, so a bill in an excluded category is not counted as still to come

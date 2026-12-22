---
id: 16
title: 'Recurring detection API'
state: merged
depends: [5, 6, 35]
builder: claude-sonnet-5-6
verifier: gemini-4-neon
commit: c61b842af6743909e8dd5eac82f3ab3387b2813e
---

## Acceptance

- Area: detection rules in `packages/domain`, storage in `packages/db`, routes in `apps/server`
- Follows "Adding a route" in the server README. Writes go through the audit log as one undoable batch, and re-type what they change in the same transaction
- Detects weekly, every two weeks, twice a month, monthly, quarterly and yearly bills and income from merchant, interval and amount. Copes with weekends, months of different length, a missed month, price changes, varying amounts such as electricity, and two subscriptions at one merchant
- Clear matches count at once. Uncertain ones are suggestions that wait for a click and count for nothing. Transfers and card payments are never suggested
- Groceries, fuel, coffee and other habits are not bills. The mock household and a set of awkward made-up histories measure this: no wrong bill counted by itself, and at least 9 of 10 real ones found once they have three occurrences
- Occurrences are expected, matched, skipped or overdue, as in SPEC section 5, including last month's unpaid bill. Exactly one transaction per occurrence, and the match survives pending to posted
- Edit name, category, amount, interval and next date, add one by hand from a transaction, skip an occurrence, and stop or dismiss a bill. A dismissed one is never suggested again
- A shared bill can have an expected credit, matched on its own
- Price changes are flagged with the old and new amount and the date
- Upcoming, paid and overdue lists for a month, and yearly cost per bill and in total
- Running detection again changes nothing. It never overrides the user. After a sync it only looks at merchants that changed
- 100,000 transactions take under a second from scratch and under 50 ms after a sync

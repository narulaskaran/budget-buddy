---
id: 20
title: 'Accounts, balances, holdings and net worth API'
state: merged
depends: [5, 6, 35]
builder: grok-4.7
verifier: gemini-4-neon
commit: 1f06d9a87f83043d79bad6889b58d1ebe633c1e2
---

## Acceptance

- Follows "Adding a route" in the server README. Writes go through the audit log as one undoable batch, and re-type what they change in the same transaction
- Area: `apps/server` routes and `packages/db` queries for accounts, balances, holdings and net worth
- Accounts grouped by kind, with current and available balance, credit limit, card utilisation, "as of", and a balance that is unknown shown as unknown
- Rename, hide from lists, close and reopen accounts. The bank's own name is kept. A closed account keeps its history
- Manual accounts, such as a home, a car or cash: create, edit, dated balances, and close. They can be debts
- Net worth now and over time, by day, week or month, by kind and in total. Each day uses the latest known balance up to that day. Estimated parts are marked. It starts when there is something to show, and an account joining later must not look like a sudden gain without saying so
- Accounts in other currencies are listed and left out of totals, with a notice
- Holdings with quantity, price, value, cost basis and gain where the bank supplies them, blank where not, combined per security on request. Never added to the account's balance
- Investment transactions listed separately, never as spending
- Five years of daily balances for 20 accounts come back in under 50 ms

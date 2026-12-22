---
id: 35
title: 'Connector interface and mock bank data'
state: merged
depends: [1, 3]
builder: claude-sonnet-5-6
verifier: grok-4.7
commit: 3ce5984924fcc9cc9c6a7c9084979caafe014472
---

## Acceptance

- Area: `packages/connectors`. It may import `packages/domain` but never the database or server
- One interface covers everything v1 needs from a bank provider: start a link (two product choices), start a repair, exchange, one page of transaction changes from a cursor, accounts and balances, holdings with securities, investment transactions, connection status with consent expiry, and permanent removal. Plaid (item 9) must fit it without changing it, checked against Plaid's documentation
- Results use the app's conventions from SPEC section 5: signed integer cents, calendar dates as text, unknown as null. Signs and decimals are converted once, inside the connector, with the functions in `packages/domain`. The provider's raw payload is passed along unchanged, without tokens
- Failures are a small closed set of kinds that the app can act on: login needed, consent expired, history not ready, changed during pagination, rate limited with a wait time, temporarily down, refused. Each says in plain words what to do
- Access tokens are a separate type that prints as `[hidden]` in logs, errors and JSON
- Every call takes an abort signal and has a time limit
- The mock is deterministic: the same seed and "today" give the same bytes, in any time zone. "Today" is passed in, never read from the clock
- The mock covers 24 months across checking, savings, two cards, a loan, a brokerage and one account in another currency: tips, expired holds, refunds (partial, full, several for one purchase), own-account transfers, card payments, unpaired transfers, split-worthy purchases, price rises, shared rent with a roommate's half, paychecks, dividends, trades and fees, and a merchant with many visits
- It looks like a believable household: amounts, merchants, rhythms and seasons make sense, it stays within its income, and generic names are used throughout. It will be the public demo, so the charts must tell a story
- Balances agree with the transactions on every day
- The mock plays a timeline: later syncs bring new rows, pending rows post under new IDs, holds expire, rows are changed and removed, and a removal can arrive on a different page from its replacement
- Tests can ask for each awkward case by name: every failure kind, empty early history, repeated pages, a cursor replay, a change during pagination, a broken connection and its repair, duplicate accounts at the same bank
- A size option gives 100,000 transactions in under 5 seconds
- One set of contract tests runs against any connector. The mock passes it now and Plaid will later

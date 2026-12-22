---
id: 8
title: 'Ingestion: pending to posted, transfer pairing, serialised idempotent sync'
state: merged
depends: [5, 6, 35]
builder: grok-4.7
verifier: gemini-4-neon
commit: b704d022a66a467266b76335da02e1111a652c6e
---

## Acceptance

- Area: `packages/db` for storage and `apps/server` for the job. Works against the connector interface and the mock only
- One sync at a time per connection, whatever started it. A second request joins the running one. A sync left behind by a killed process does not block the next
- All pages are collected before anything is written. No transaction is held open during a network call
- Data and the new cursor commit together, and only if the stored cursor is still the one the sync started from. The "changed during pagination" error restarts from the first cursor, with a limit on attempts
- Replaying, overlapping, reordering and late syncs change nothing and never move a cursor backwards. Killing the process at any point leaves either the old state or the new one
- Pending to posted follows SPEC section 5, including a removal and its replacement on different pages, tips, expired holds and the ask-in-To-Review case. A replacement keeps the user's category, notes, tags, splits, spreading, exclusion and reviewed state
- A recurring match moves with the replacement, and stays matched
- A changed bank amount on a split transaction adds or adjusts one uncategorised split and flags it
- User edits, rule choices and agent choices survive any later sync
- Accounts, balances, securities, holdings and investment transactions are stored. Each day has one snapshot per account, and a fetch is a complete picture, not an addition. A missing balance stays unknown
- An account that disappears or is closed at the bank keeps its history
- Checking, savings, cash and card balances are filled in backwards from posted transactions and marked estimated. A real snapshot always wins over an estimate
- After a sync, new and changed rows are typed, paired and searchable in the same transaction
- Every 6 hours, on start when stale, and on request. More often while history is still importing. Failures back off, record a plain reason on the connection, and never stop the server
- Importing 24 months and 100,000 rows does not block requests for more than 100 ms at a time
- The schema gains what the connector interface returns and the tables can't hold yet: a holding whose value is unknown, whether a security is cash-like, and an investment row's name and subtype. This is a new migration
- Item 8 must apply sync pages in order: a pending row can be added on one page and removed on a later page of the same update. An empty first answer still has a cursor to pass back

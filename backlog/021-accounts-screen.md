---
id: 21
title: 'Accounts screen'
state: merged
depends: [7, 20, 50]
builder: claude-sonnet-5-5
verifier: gemini-4-neon
commit: a5ff95fc4c4cf55a2b226b44ddef5742e98777cc
---

## Acceptance

- Built from the components in `DESIGN_SYSTEM.md` section 8 and meets its rubric at 360, 768, 1024 and 1440 px, dark and light. Loading, empty, filtered-to-nothing and failed states are designed
- Data comes through the typed client and TanStack Query. Changes show at once, go back with a message if the server refuses, and offer Undo. Nothing jumps when data arrives
- Playwright tests run the real server on the demo household, by mouse, by keyboard only and at phone width, and compare every figure on the screen with the API's
- Net worth now and over time with a range switch, what changed since the start of the range, assets against debts, and estimated parts marked
- Accounts by kind with balance, "as of", card use with its limit, and unknown balances shown as unknown. Accounts in other currencies are listed apart with the notice
- An account's page has its balance over time and its transactions, and for investments its holdings with value, cost and gain where the bank supplies them, and investment activity
- Rename, hide, close and reopen. Add a home, car, cash or debt by hand and update its value by date
- Holdings across all accounts, combined per security on request

---
id: 12
title: 'Transactions screen and keyboard triage'
state: merged
depends: [7, 11, 50]
builder: claude-sonnet-5-5
verifier: gemini-4-neon
commit: 3cfd5f73fa3e31df8672a17a8d21ba29c346f28d
---

## Acceptance

- Built from the components in `DESIGN_SYSTEM.md` section 8 and meets its rubric at 360, 768, 1024 and 1440 px, dark and light. Loading, empty, filtered-to-nothing and failed states are designed
- Data comes through the typed client and TanStack Query. Changes show at once, go back with a message if the server refuses, and offer Undo. Nothing jumps when data arrives
- Playwright tests run the real server on the demo household, by mouse, by keyboard only and at phone width, and compare every figure on the screen with the API's
- The whole history scrolls smoothly at 100,000 rows: only visible rows are drawn, more load before the end is reached, and going back returns to the same place
- Search answers while typing. Filters from item 11 can be added, switched to "not", edited and removed; they live in the address, so a link or a reload shows the same list. Live totals follow the filters
- Triage by keyboard: next, previous, accept, change category by typing a few letters, own account or spending, exclude, tag, note, open, undo, and a help sheet with every key. On a phone the same by large buttons
- The review pile shows what is left and ends in a small moment of delight
- Select several, or all that match the filter; the bar says how many, shows the effect before applying, and undoes as one step
- Pending, transfer, refund, split, spread, excluded and recurring rows are recognisable without colour alone
- The `TransactionList` in item 7 is reused, not copied

---
id: 17
title: 'Recurring screen'
state: merged
depends: [7, 16, 50]
builder: claude-sonnet-5-5
verifier: gemini-4-neon
commit: 34c8a5e3846222466713304b545cb1895f82d4ad
---

## Acceptance

- Built from the components in `DESIGN_SYSTEM.md` section 8 and meets its rubric at 360, 768, 1024 and 1440 px, dark and light. Loading, empty, filtered-to-nothing and failed states are designed
- Data comes through the typed client and TanStack Query. Changes show at once, go back with a message if the server refuses, and offer Undo. Nothing jumps when data arrives
- Playwright tests run the real server on the demo household, by mouse, by keyboard only and at phone width, and compare every figure on the screen with the API's
- Upcoming, paid and overdue for the month on one timeline, with what is still to come and the yearly cost
- Suggestions wait in their own place with the reason and past charges; confirm or dismiss in one step
- A bill's page shows its charges over time, price changes with old and new amount, and lets you edit name, category, amount, interval, next date and a roommate's expected share, skip one, stop or dismiss it
- Add a bill by hand or from a transaction. "Probably ended" bills are set apart

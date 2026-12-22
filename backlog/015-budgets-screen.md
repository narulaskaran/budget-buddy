---
id: 15
title: 'Budgets screen'
state: merged
depends: [7, 14, 50]
builder: claude-sonnet-5-5
verifier: gemini-4-neon
commit: aa071071878a0e95c9b78910223e4fe26bc92409
---

## Acceptance

- Built from the components in `DESIGN_SYSTEM.md` section 8 and meets its rubric at 360, 768, 1024 and 1440 px, dark and light. Loading, empty, filtered-to-nothing and failed states are designed
- Data comes through the typed client and TanStack Query. Changes show at once, go back with a message if the server refuses, and offer Undo. Nothing jumps when data arrives
- Playwright tests run the real server on the demo household, by mouse, by keyboard only and at phone width, and compare every figure on the screen with the API's
- Groups and categories with budget, spent, left and today's mark. Month switcher. Totals for the group and the month, and Free to Spend as on Overview
- Type an amount and choose "this month only" or "from now on"; the difference is clear before saving
- Rollover per category: on, off, reset, and where this month's amount comes from
- Unbudgeted spending is listed with one step to give it a budget. First visit offers the suggested amounts, editable, applied only on request
- Add, rename, reorder, recolour, exclude, merge and delete categories and groups, with what will move shown first. Works by keyboard
- Switching budgeting off keeps the amounts and shows the comparison with your average instead

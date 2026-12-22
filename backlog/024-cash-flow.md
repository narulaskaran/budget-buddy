---
id: 24
title: 'Cash flow'
state: merged
depends: [7, 22]
builder: claude-opus-5-6
verifier: gemini-4-neon
commit: 39ae9b72f23b0663ef5ba2c679a1731603e7b764
---

## Acceptance

- Built from the components in `DESIGN_SYSTEM.md` section 8 and meets its rubric at 360, 768, 1024 and 1440 px, dark and light. Loading, empty, filtered-to-nothing and failed states are designed
- Data comes through the typed client and TanStack Query. Changes show at once, go back with a message if the server refuses, and offer Undo. Nothing jumps when data arrives
- Playwright tests run the real server on the demo household, by mouse, by keyboard only and at phone width, and compare every figure on the screen with the API's
- Any date range with quick choices, and a comparison with the period before
- Sankey from income to groups to categories to what's left, with a readable form at phone width and a table twin. Clicking any part opens the matching transactions
- Income against spending by month, and category trends with chosen categories
- Switches for cash or budget date and for excluded items, explained in a few words. Everything lives in the address

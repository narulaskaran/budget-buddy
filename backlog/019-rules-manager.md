---
id: 19
title: 'Rules manager'
state: active
depends: [7, 18]
builder:
verifier:
commit:
---

## Acceptance

- Built from the components in `DESIGN_SYSTEM.md` section 8 and meets its rubric at 360, 768, 1024 and 1440 px, dark and light. Loading, empty, filtered-to-nothing and failed states are designed
- Data comes through the typed client and TanStack Query. Changes show at once, go back with a message if the server refuses, and offer Undo. Nothing jumps when data arrives
- Playwright tests run the real server on the demo household, by mouse, by keyboard only and at phone width, and compare every figure on the screen with the API's
- The list reads as sentences ("When the merchant contains… set category to…"), in order, each with how often it applied. Reorder by drag and by keyboard, switch off, edit, delete with Undo
- The editor previews matching transactions while you type, with before and after, and asks whether to apply to history
- Create a rule from a transaction with sensible values filled in
- Explains why a rule doesn't touch a transaction the user has set by hand

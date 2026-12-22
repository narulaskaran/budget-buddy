---
id: 13
title: 'Detail drawer, splits, spreading'
state: merged
depends: [12]
builder: claude-sonnet-5-5
verifier: gemini-4-neon
commit: d102af0712b7680f88d280e4b70b798f6c2f31cb
---

## Acceptance

- Built from the components in `DESIGN_SYSTEM.md` section 8 and meets its rubric at 360, 768, 1024 and 1440 px, dark and light. Loading, empty, filtered-to-nothing and failed states are designed
- Data comes through the typed client and TanStack Query. Changes show at once, go back with a message if the server refuses, and offer Undo. Nothing jumps when data arrives
- Playwright tests run the real server on the demo household, by mouse, by keyboard only and at phone width, and compare every figure on the screen with the API's
- The drawer opens from any transaction anywhere, has its own address, and moves to the next or previous row without closing
- Shows the bank's own text, account, both dates, state, how the category was set and by whom, the paired transfer or refund with a link, the recurring bill, and the history of changes with Undo
- Edits merchant name, category, tags, note, type, excluded and reviewed
- Splitting: add parts, type amounts or percentages, "the rest goes here", with the remaining amount always visible. It can't be saved until it adds up. Clearing the split gives back the original
- Spreading over 3, 6 or 12 months shows what lands in which month before saving
- Offers "always do this for this merchant", which opens a prepared rule once item 19 exists

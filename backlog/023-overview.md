---
id: 23
title: 'Overview'
state: merged
depends: [7, 12, 22]
builder: claude-opus-5-6
verifier: gemini-4-neon
commit: 74627b809247127668d3fe7c0a8f1af462f18c03
---

## Acceptance

- Built from the components in `DESIGN_SYSTEM.md` section 8 and meets its rubric at 360, 768, 1024 and 1440 px, dark and light. Loading, empty, filtered-to-nothing and failed states are designed
- Data comes through the typed client and TanStack Query. Changes show at once, go back with a message if the server refuses, and offer Undo. Nothing jumps when data arrives
- Playwright tests run the real server on the demo household, by mouse, by keyboard only and at phone width, and compare every figure on the screen with the API's
- The first thing seen is Free to Spend, or this month against your average until budgets exist, with the sum behind it one step away
- Pace curve, a few things to review that can be answered in place, budgets under pressure, upcoming bills, net this month, anything unusual with its reason, and connection trouble when there is any
- Each part leads to the matching screen with the matching filters
- One request, drawn in one go, under a second on the built app with 100,000 transactions
- Every worked example in SPEC section 5 shows the expected figures here
- A calm, delightful page: compare with `gallery/sample-overview`, which is the standard to beat
- Shows `BackupWarning` from item 30 when the last backup failed or is old

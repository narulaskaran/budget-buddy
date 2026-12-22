---
id: 32
title: 'Performance and visual polish'
state: merged
depends: [23, 24, 25, 26, 27, 28, 29, 30, 31]
builder: claude-opus-5-6
verifier: gemini-4-neon
commit: 93f42818d7a39bd22f1d77c9be2e29d599b5484b
---

## Acceptance

- `monthSummary` on 100,000 transactions with many refunds at one merchant takes about 700 ms; bring it under 500 ms
- With 100,000 transactions on the server: search under 50 ms, Overview under 200 ms
- On a simulated mid-range phone: first useful view under 2 seconds from a cold start, no visible stutter when scrolling or switching months
- One careful look over every screen at four widths, dark and light, against the rubric in `DESIGN_SYSTEM.md`, side by side so that they feel like one app: spacing, type, motion, wording, empty and error states. The list of findings is fixed or consciously left
- Accessibility: every screen by keyboard, by name with a screen reader's view, at 200% zoom, with reduced motion
- The upgrade rehearsal from item 30 passes again with the final schema

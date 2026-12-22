---
id: 26
title: 'Custom dashboard'
state: active
depends: [25]
builder:
verifier:
commit:
---

## Acceptance

- Built from the components in `DESIGN_SYSTEM.md` section 8 and meets its rubric at 360, 768, 1024 and 1440 px, dark and light. Loading, empty, filtered-to-nothing and failed states are designed
- Data comes through the typed client and TanStack Query. Changes show at once, go back with a message if the server refuses, and offer Undo. Nothing jumps when data arrives
- Playwright tests run the real server on the demo household, by mouse, by keyboard only and at phone width, and compare every figure on the screen with the API's
- Pin saved views to a dashboard, arrange and size them by drag and by keyboard, one column on a phone
- Several dashboards with names; a good starter one that can be brought back
- A shared date range can override the widgets' own, and says so
- A widget that fails doesn't take the others with it. Twelve widgets on 100,000 transactions load in under two seconds

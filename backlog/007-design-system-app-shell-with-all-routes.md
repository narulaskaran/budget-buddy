---
id: 7
title: 'Design system, app shell with all routes, component gallery, visual checks'
state: merged
depends: [1]
builder: grok-4.7
verifier: claude-opus-5-6
commit: e9bbcfad1e67846bcb67ae6c94fb758d9683b0a7
---

## Acceptance

- Gallery shows every component in dark, light and phone width
- Contrast, tabular numbers and overflow are checked by machine
- Every v1 route exists with a designed empty state
- Area: `apps/web`, `DESIGN_SYSTEM.md`, browser tests. No API work; screens use typed sample data
- `DESIGN_SYSTEM.md` comes first: colour, type, spacing, elevation, motion, chart rules, voice, and a written visual rubric that verifiers use for every later screen
- It looks like a finished product someone would choose over Copilot Money: a clear point of view, deep navy dark mode, crisp light mode, no default shadcn look
- Components: money amounts, category chips with emoji and colour, transaction row, budget bar, pace chart, Sankey, trend charts, KPI, filters, date range, drawer, dialog, command palette, toasts, skeletons, empty and error states
- Charts share one theme, use a colourblind-safe palette checked by machine, and stay legible at phone width
- Tabular numbers everywhere, no layout shift when data loads, motion that respects reduced-motion settings
- Works by keyboard with visible focus; axe finds no serious issue in either theme
- Routes: Overview, Transactions, Budgets, Recurring, Accounts, Cash flow, Dashboards, Rules, Connections, Settings. Phone navigation is designed, not a squeezed sidebar
- Fonts and assets are bundled; the page makes no outside request
- Screenshots of the gallery and shell in dark, light and phone width are produced by the gate. The orchestrator looks at them before merge

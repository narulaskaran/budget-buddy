---
id: 25
title: 'Saved views and chart export'
state: merged
depends: [7, 22]
builder: claude-opus-5-6
verifier: gemini-4-neon
commit: a34168c3fa3a98a7c832a058ef9740e68d01692b
---

## Acceptance

- Any query from item 22 can be built, named, saved, changed, copied and deleted, and shown as bars, line, donut, table or a single figure. Choices that don't fit the data aren't offered
- The builder shows the result while editing, at every width in the rubric, by keyboard too
- Relative dates stay relative when saved
- CSV holds exactly the figures shown; PNG has the title, range and legend and is readable in dark and light
- A view whose category or account is gone still opens and says what's missing
- Built with the shared filter and chart components. Tested in Playwright on the demo household

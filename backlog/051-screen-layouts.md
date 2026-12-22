---
id: 51
title: 'Layouts of the main screens, with sample data'
state: merged
depends: [7]
builder: gpt-6.3-astra
verifier: claude-opus-5-6
commit: 577cb2aaa3db13c2aa68a4fe5a520d0936bae500
---

## Acceptance

- One view per main screen in `apps/web/src/screens`, fed by typed props, shown in the gallery with normal, loading, empty and awkward sample data
- Meets the rubric in `DESIGN_SYSTEM.md` at 360, 768, 1024 and 1440 px, dark and light, and the screens feel like one app
- The screen items connect these views to the server; they don't draw their own

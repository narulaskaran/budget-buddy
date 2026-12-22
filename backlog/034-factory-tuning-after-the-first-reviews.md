---
id: 34
title: 'Factory tuning, round 1: providers in config, faster quick check, automatic rule-breaking check'
state: ready
depends: [2]
builder:
verifier:
commit:
---

## Acceptance

- Area: `tools/`, gate scripts and test configuration only
- Models and their providers come from config, with Gemini added. Nothing in `tools/factory` is specific to this app
- The factory's own tests run in `check:full`, not `check:fast`, and `check:fast` is back to about 15 seconds or less
- A mutation check breaks the lines a candidate changed, one at a time, in rule-heavy code (`packages/domain` first) and lists the breaks no test noticed. It has a time limit and reports to the verifier; it blocks a merge only once it has proved reliable
- `candidate` records how long each gate took

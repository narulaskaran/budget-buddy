---
id: 37
title: 'Faster quick check, and a check that finds weak tests'
state: merged
depends: [34]
builder: gemini-4-neon
verifier: grok-4.7
commit: 99247b92325cb21241dc698e49088c25e9d90c6d
---

## Acceptance

- Area: `tools/` outside `tools/factory`, root scripts, `AGENTS.md` and `FACTORY.md`
- The factory's own tests run in `check:full`, not `check:fast`, and `check:fast` is back to about 15 seconds or less
- A mutation check breaks the lines a candidate changed, one at a time, in rule-heavy code (`packages/domain` first) and lists the breaks no test noticed. It has a time limit and reports to the verifier; it blocks a merge only once it has proved reliable
- The mutation check limits its own memory and workers, and cleans up when stopped

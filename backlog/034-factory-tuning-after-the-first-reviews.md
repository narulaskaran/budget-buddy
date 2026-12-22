---
id: 34
title: 'Factory tuning, round 1: providers in config, faster quick check, automatic rule-breaking check'
state: active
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
- An ignored file that sits where an incoming folder must go stops the merge instead of being replaced, and so does an ignored broken symlink
- Each of these protections has a test that fails when it is removed: unknown builder model, untracked files left by a gate, gate config that changed after `candidate`, item not active, candidate touching `backlog/`, and the three conditions for finishing a checkout automatically (main has not moved on, nothing staged, no ignored file in the way)
- Gate files also include scripts and dev dependencies in every `package.json`, `docker-compose.yaml`, `pnpm-workspace.yaml` and `e2e/require-run.ts`
- Printed commands work when the path contains spaces
- The factory's own tests take about 5 seconds. Known costs: the git wrapper starts Node for every git call, tests run one at a time, and one test sleeps for 1.5 seconds. No crash case is dropped
- `merge` reads and updates the backlog with a few git calls, not several per item

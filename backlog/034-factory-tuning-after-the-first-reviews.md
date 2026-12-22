---
id: 34
title: 'Factory tuning, round 1: providers in config, faster tests, stronger protections'
state: merged
depends: [2]
builder: gemini-4-neon
verifier: grok-4.7
commit: 838766fdd441e8fae2d33c6fc0fbd5fc592f651b
---

## Acceptance

- Area: `tools/factory` only. The rest of this round is item 37
- Models and their providers come from config, with Gemini added. Nothing in `tools/factory` is specific to this app
- `candidate` records how long each gate took
- An ignored file that sits where an incoming folder must go stops the merge instead of being replaced, and so does an ignored broken symlink
- Each of these protections has a test that fails when it is removed: unknown builder model, untracked files left by a gate, gate config that changed after `candidate`, item not active, candidate touching `backlog/`, and the three conditions for finishing a checkout automatically (main has not moved on, nothing staged, no ignored file in the way)
- Gate files also include scripts and dev dependencies in every `package.json`, `docker-compose.yaml`, `pnpm-workspace.yaml` and `e2e/require-run.ts`
- Printed commands work when the path contains spaces
- The factory's own tests take about 5 seconds. Known costs: the git wrapper starts Node for every git call, tests run one at a time, and one test sleeps for 1.5 seconds. No crash case is dropped
- `merge` reads and updates the backlog with a few git calls, not several per item

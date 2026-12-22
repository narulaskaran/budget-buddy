---
id: 52
title: 'Factory tuning, round 2: gates by changed files, no leftovers, health check'
state: merged
depends: [34, 37]
builder: claude-sonnet-5-6
verifier: gemini-4-neon
commit: f6266c5c8eacc4bf27cc90b1bae3097604f37506
---

## Acceptance

- A gate can name the paths that need it. `candidate` skips a gate whose paths weren't touched, records which ones it skipped, and `--full` runs all. The list comes from main, never from the branch
- `candidate` runs its gates in a named scope with a memory limit and its own temporary folder on disk. Nothing is left running or on disk after success, failure, time-out or Ctrl-C
- `rebase <branch>` rebases on main, regenerates generated files with a command from the config, and stops with the file names on a real conflict
- `doctor` prints memory, load, leftover processes and folders, and gates that became slower, with a non-zero exit when something needs action
- `merge` accepts a rebased commit without a new review only if its patch is the same as the reviewed one; a changed `providers` list counts as a config change
- A hook blocks ordinary commits of code on `main`; backlog and documents are allowed

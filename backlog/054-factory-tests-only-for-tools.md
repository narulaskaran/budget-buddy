---
id: 54
title: 'Run the factory tests only when tools change'
state: merged
depends: [52]
builder: claude-opus-5-6
verifier: composer-2.5
commit: 5e06723b97fdb3d60661c712373e8414f3ca066d
---

## Acceptance

- A change to the app no longer runs the factory's own tests (about 26 s, and sensitive to load). It still runs the quick check, the build and all browser tests
- A change under `tools/`, to `package.json` or to the lockfile runs `check:full` as before

---
id: 54
title: 'Run the factory tests only when tools change'
state: active
depends: [52]
builder:
verifier:
commit:
---

## Acceptance

- A change to the app no longer runs the factory's own tests (about 26 s, and sensitive to load). It still runs the quick check, the build and all browser tests
- A change under `tools/`, to `package.json` or to the lockfile runs `check:full` as before

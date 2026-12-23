---
id: 61
title: "Let the gates alone vouch for a small change"
state: merged
depends: [60]
builder: claude-opus-5-6
verifier: none
commit: 8a4a0223da4949378eff26c52643ad9da91ef896
---

## Acceptance

- `merge --verifier none` takes a candidate on its gates and records that no one reviewed it
- Every other check of a merge stays as it was

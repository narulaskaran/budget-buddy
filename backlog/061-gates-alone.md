---
id: 61
title: "Let the gates alone vouch for a small change"
state: active
depends: [60]
builder:
verifier:
commit:
---

## Acceptance

- `merge --verifier none` takes a candidate on its gates and records that no one reviewed it
- Every other check of a merge stays as it was

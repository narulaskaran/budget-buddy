---
id: 2
title: 'Factory CLI, tested on a throwaway repo: failing gate, stale base, wrong commit, same-provider verifier, interrupted merge'
state: ready
depends: []
builder:
verifier:
commit:
---

## Acceptance

- `status`, `candidate` and `merge` behave as in FACTORY.md section 3
- Tests on a throwaway repo cover: failing gate, stale base, wrong commit, same-provider verifier, interrupted merge, two merges at once
- No runtime dependencies beyond Node 24 and git

---
id: 2
title: 'Factory CLI, tested on a throwaway repo: failing gate, stale base, wrong commit, same-provider verifier, interrupted merge'
state: merged
depends: []
builder: grok-4.7
verifier: gemini-4-neon
commit: 4b0394bd0787843d8b1beffda248331cfaf71b53
---

## Acceptance

- `status`, `candidate` and `merge` behave as in FACTORY.md section 3
- Tests on a throwaway repo cover: failing gate, stale base, wrong commit, same-provider verifier, interrupted merge, two merges at once
- No runtime dependencies beyond Node 24 and git
- Area: `tools/factory` only. TypeScript run directly by Node 24, no npm dependencies, no root files or lockfile
- Tests use `node --test` on throwaway repos with fake gates; gate commands come from a small config file. Nothing ever touches the real `main`
- Gate records, logs and the lock live under the shared git directory, and each record is bound to one exact commit
- `candidate` records the builder; `merge` refuses when the verifier's provider matches the builder's
- The fast-forward also updates the checkout that has `main`, and refuses if that checkout is dirty
- After a merge the CLI writes state, builder, verifier and commit into the item file. That bookkeeping commit may touch only `backlog/`, and later candidates tolerate such commits on `main` without a fresh review
- The lock survives a crash (a dead holder is detected) and an interrupted merge can be rerun safely, from any point it was killed

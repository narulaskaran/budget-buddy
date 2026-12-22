---
id: 8
title: 'Ingestion: pending to posted, transfer pairing, serialised idempotent sync'
state: ready
depends: [5, 6]
builder:
verifier:
commit:
---

## Acceptance

- When a posted row replaces a pending one, a recurring occurrence matched to the pending row moves to the posted row in the same transaction

_The orchestrator adds the rest from SPEC.md before dispatch._

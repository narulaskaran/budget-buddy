---
id: 29
title: 'MCP write tools, undo and activity feed'
state: ready
depends: [28, 18]
builder:
verifier:
commit:
---

## Acceptance

- Every change is labelled in the activity feed with the name of the agent's token, so several connected agents can be told apart, and each can undo only its own batches

_The orchestrator writes the rest from SPEC.md before dispatch._

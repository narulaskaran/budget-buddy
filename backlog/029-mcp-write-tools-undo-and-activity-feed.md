---
id: 29
title: 'MCP write tools, undo and activity feed'
state: merged
depends: [28, 18]
builder: claude-opus-5-6
verifier: gemini-4-neon
commit: 2bd1279eae18a8c4d20c3a5e8305badaa7206f3b
---

## Acceptance

- Every change is labelled in the activity feed with the name of the agent's token, so several connected agents can be told apart, and each can undo only its own batches
- Tools for the `write` scope: categorise, note, tag, mark reviewed, link or unlink a transfer pair, create a rule (a preview first, applied with the preview's code), create a dashboard widget, start a sync, and undo its own batch
- Never possible with any scope: deleting accounts or transactions, changing bank amounts or dates, touching keys or tokens, linking or removing banks. Tested by trying
- Bulk changes are limited to 500 rows a call and say what changed. The same call sent twice changes nothing the second time
- An agent's choice never overrides the user's, and the user's later choice always wins
- Settings shows the activity feed: who, what, when, before and after, with Undo per batch, filtered by agent. Undo says what it skipped and why

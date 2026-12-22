---
id: 39
title: 'Performance audit of the foundation, the tests and the tools'
state: merged
depends: [5, 6, 7, 37]
builder: gemini-4-neon
verifier: claude-opus-5-6
commit: 632d10cad6e1f916430264af860255524676bfe6
---

## Acceptance

- Measured first, on 100,000 transactions in ordinary and awkward shapes, then fixed where it pays: start-up, typing, the ledger view and its totals, common reads, server memory, and the web app's load and theme switch. Before and after for each change
- Same results as before: every existing test passes, none is loosened except for time limits that fail only on a busy machine
- `check:fast` under 15 seconds and `check:full` clearly faster, on an otherwise idle machine, without dropping a check
- Tests and tools leave nothing behind: no process and no temporary folder, also after a timeout, a failure or Ctrl-C. Each has a check
- Large temporary data goes to disk, since `/tmp` can be held in memory
- Changes that cost more in complexity than they give in speed are listed, not made

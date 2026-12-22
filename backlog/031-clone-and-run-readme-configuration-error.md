---
id: 31
title: 'Clone-and-run: README, configuration errors, both CPU architectures'
state: merged
depends: [6, 7]
builder: claude-opus-5-6
verifier: gemini-4-neon
commit: 8239a1e5e8d70d7ec67cc263bfd1252c3049b640
---

## Acceptance

- `README.md`: what it is, a screenshot, three commands to demo data, connecting Plaid step by step, opening it to a home network or Tailscale and why never to the internet, updating, backing up and restoring, connecting agents, and what it doesn't do. An agent with only the README gets it running from a fresh clone
- Every wrong or missing setting stops the start with one plain sentence that names the setting and the fix. Each has a test
- Images build and start on `amd64` and `arm64` (the second through emulation), as a normal user, with a named volume and with a bind mount
- `LICENSE` is present, and a check finds no personal name, host, address, path or real data in the files or the history

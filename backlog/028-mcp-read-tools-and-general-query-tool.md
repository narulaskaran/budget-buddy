---
id: 28
title: 'MCP read tools and general query tool'
state: ready
depends: [22, 20]
builder:
verifier:
commit:
---

## Acceptance

- Works with any MCP client that speaks Streamable HTTP and sends a bearer token, and is meant to be connected to several agents at once
- One named token per agent, made and revoked in Settings, shown once and stored hashed, with scope `read`, `suggest` or `write` and a last-used time. Revoking one doesn't disturb the others
- Settings shows ready-to-paste setup for Claude Code, Codex, Cursor and generic JSON, using the address the page was opened on
- `docs/mcp.md` covers the same setup, the tools, the scopes and a first question to try
- Checked with the official MCP client library and at least two real agent command-line tools, against mock data
- Tool names, descriptions and errors are clear enough that an agent with no other instructions picks the right tool; results are compact and paged

_The orchestrator writes the rest from SPEC.md before dispatch._

---
id: 28
title: 'MCP read tools and general query tool'
state: merged
depends: [22, 20]
builder: claude-opus-5-6
verifier: gemini-4-neon
commit: 233d2cc56775227b29d422976c8f3f40dda26579
---

## Acceptance

- Works with any MCP client that speaks Streamable HTTP and sends a bearer token, and is meant to be connected to several agents at once
- One named token per agent, made and revoked in Settings, shown once and stored hashed, with scope `read`, `suggest` or `write` and a last-used time. Revoking one doesn't disturb the others
- Settings shows ready-to-paste setup for Claude Code, Codex, Cursor and generic JSON, using the address the page was opened on
- `docs/mcp.md` covers the same setup, the tools, the scopes and a first question to try
- Checked with the official MCP client library and at least two real agent command-line tools, against mock data
- Tool names, descriptions and errors are clear enough that an agent with no other instructions picks the right tool; results are compact and paged
- Uses the official MCP server library, in the same process, stateless, through the existing access seam: no token or a wrong one gives 401, any browser origin is refused
- Tools: search transactions and one in detail, month summary, budgets, cash flow, recurring, accounts and net worth, holdings, unusual spending, categories and accounts with their IDs, and one general query with item 22's structure. No SQL
- Totals equal the web app's for the same question, tested on the demo household
- `suggest` adds one tool that proposes categories with a reason. They wait in To Review, are labelled, and change no total until accepted
- Results never hold tokens, keys, account numbers beyond the mask, or raw bank payloads. Text from banks is marked as data in the tool descriptions, since a merchant name could contain instructions
- A result is at most about 8,000 tokens and says how to get the rest

# Connect your agents

Budget Buddy is also an MCP server, so an assistant can answer questions about your money and, if you let it, suggest or make changes. It works with any agent that speaks MCP over Streamable HTTP and can send a bearer token. Connect as many as you like, each with its own token.

## Add one

1. Open **Settings**, then **Agents**, then **Add an agent**.
2. Name it and choose what it may do.
3. Copy the setup for your agent. The token in it is shown only once.

The page fills in the address you opened it on. The agent has to reach that same address, so open the page from the computer the agent runs on.

If you lose a token, remove the agent and add it again. Removing one stops it at once and leaves the others alone.

In the setups below, `http://budget.local:8420` stands for your address and `bb_…` for the token.

### Claude Code

```sh
claude mcp add --scope user --transport http budget-buddy http://budget.local:8420/mcp --header "Authorization: Bearer bb_…"
```

### Codex

Add this to `~/.codex/config.toml`:

```toml
[mcp_servers.budget-buddy]
url = "http://budget.local:8420/mcp"
http_headers = { Authorization = "Bearer bb_…" }
```

### Cursor

Put this in `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "budget-buddy": {
      "url": "http://budget.local:8420/mcp",
      "headers": { "Authorization": "Bearer bb_…" }
    }
  }
}
```

### Others

Most agents take this in their MCP settings:

```json
{
  "mcpServers": {
    "budget-buddy": {
      "type": "http",
      "url": "http://budget.local:8420/mcp",
      "headers": { "Authorization": "Bearer bb_…" }
    }
  }
}
```

An agent that runs inside a web page can't connect: requests from browsers are refused, so that no website you visit can use a token.

## Try it

- How is my month going?
- What did I spend on groceries in each of the last six months?
- Which subscriptions got more expensive this year?
- Look at what is waiting for review and suggest a category for each.

## What each choice allows

| Choice           | Scope     | What it adds                                                                      |
| ---------------- | --------- | --------------------------------------------------------------------------------- |
| Read             | `read`    | Answers questions. Changes nothing.                                               |
| Read and suggest | `suggest` | Suggests categories. They wait in To Review and change no total until you accept. |
| Read and change  | `write`   | Everything above, and changes that are logged under its name.                     |

No agent can delete accounts or transactions, change what the bank said, see your bank keys or link a bank.

**A token is not a lock.** It limits what an agent's tools do and puts a name on its work. The web app itself has no password, so any program on your network could open it. Keep Budget Buddy off the public internet.

## Tools

| Tool                  | For                                                                               |
| --------------------- | --------------------------------------------------------------------------------- |
| `month_summary`       | How a month is going: free to spend, spending, bills and income                   |
| `query`               | Any sum: spending, income, net, counts or a monthly average, grouped and compared |
| `search_transactions` | Finding transactions, with totals of everything that matches                      |
| `get_transaction`     | Everything about one                                                              |
| `budgets`             | Budget, spending and what is left, by category                                    |
| `cash_flow`           | Income, spending and what was left over a period                                  |
| `recurring`           | Bills, subscriptions and pay, for a month or all of them                          |
| `scheduled_charges`   | Charges that were scheduled: expected, never arrived, paid or taken back          |
| `accounts`            | Every balance, and net worth now                                                  |
| `net_worth_history`   | Net worth over time                                                               |
| `holdings`            | Investments held, with gains                                                      |
| `unusual_spending`    | Large charges, price rises and categories well over average                       |
| `list_categories`     | Categories, with ids                                                              |
| `list_tags`           | Tags, with ids                                                                    |
| `suggest_categories`  | Suggesting categories (`suggest` and up)                                          |

With Read and change there are also:

| Tool                               | For                                                                             |
| ---------------------------------- | ------------------------------------------------------------------------------- |
| `change_transactions`              | Setting categories, notes and tags, and marking reviewed, for up to 500 at once |
| `create_rule`                      | Making a rule: it is previewed first, then made with the code of that preview   |
| `link_transfer`, `unlink_transfer` | Joining the two sides of a transfer, or taking them apart                       |
| `create_dashboard_widget`          | Pinning a chart, table or figure to a dashboard                                 |
| `sync_now`                         | Asking the banks for what is new                                                |
| `my_changes`                       | What this agent changed, with before and after                                  |
| `undo_change`                      | Taking back one of its own changes                                              |
| `schedule_charge`                  | Scheduling a charge that is coming, such as a bill from an email                |
| `update_scheduled_charge`          | Changing the amount, date, category or note of one not yet paid                 |
| `cancel_scheduled_charge`          | Taking one back, so it no longer counts and nothing is missed                   |
| `reconcile_scheduled_charge`       | Saying which transaction a scheduled charge turned out to be                    |

**Scheduled charges.** When an email says a bill is coming, an agent can call `schedule_charge` with the merchant, the amount in dollars and the day it will be taken. It counts against that month at once, like a bill that is due. When the bank shows a charge from the same merchant for about that amount within a few days of the date, the two are matched by themselves and it counts as paid. If nothing has come three days after the date, it is called _never arrived_: the Overview says so, and `month_summary` lists it. Sending the same charge twice is one charge. A date more than two weeks past or more than a year ahead is refused.

Amounts are dollars. A transaction's amount is negative when money leaves, and a spending total is positive. The figures are the ones the app shows, from the same code. Tools take names or ids. A long answer comes in pages of about 8,000 tokens at most.

## When an agent changes things

- **You win.** An agent never replaces a category you chose, a note you wrote, a tag you added or something you reviewed and kept. It is told what it had to skip and why. If you change what an agent did, or undo it, it can't put it back.
- **Everything is signed.** Settings, then **Activity**, lists each change with the agent's name, what was there before and after, and an **Undo** for the whole of it. Undo leaves alone what has been changed again since, and says what that was.
- **Agents are kept apart.** One agent can undo its own changes, never yours or another agent's.
- **Twice is once.** Sending the same change again does nothing.

Merchant names and descriptions come from banks and from whoever charged you, so they could hold words meant to mislead an agent. The tools tell the agent to treat them as data. That helps, but it is no guarantee: give an agent only the access it needs.

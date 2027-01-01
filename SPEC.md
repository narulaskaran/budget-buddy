# Budget Buddy: product and technical spec

**Status:** scope locked. Owner decisions applied, two independent reviews folded in.
**What it is:** a self-hosted personal finance app in the spirit of Copilot Money. Your data stays on your own server, an MCP server lets an agent work with it, and the dashboards are yours to shape. Anyone can clone the repo and run it in Docker with their own Plaid keys.

This repo will become public. Nothing in it may name a real person, host, network address, tailnet or bank account. Notes for one specific deployment live outside the repo.

## 1. Decisions

| Topic | Decision |
|---|---|
| Bank data | Plaid only, on the free Trial plan. The connector interface stays so another provider can be added later. |
| History | Request Plaid's maximum (730 days) on every link. Older history is an optional manual Copilot CSV import, after v1. |
| Access | LAN and Tailscale only. No password, no login screen. |
| Hosting | One Docker container, `docker compose up`. Clone-and-run is a release requirement. |
| Source control | Local git and worktrees. No remote until the owner creates one. |
| Merging | Agents verify and merge each other's work. No human approval step. |
| Not planned for v1 | Receipts, OFX/QFX, automatic budget rebalancing, Apple Card, Copilot import, webhooks from Plaid. |

## 2. Product principles

1. **One clear answer on open.** Free to Spend plus a spend pace curve that excludes bills, so rent on the 1st doesn't distort the month.
2. **A two-minute daily triage.** A capped To Review queue, keyboard first, with likely categories offered.
3. **Power without clutter.** A real rules manager, `NOT` filters, any date range, saved views, your own dashboard, and export from every chart.
4. **Beautiful.** Dark and light modes, each designed for itself, colour kept for meaning, tabular numbers everywhere, emoji and colour chips, colourblind-safe chart palette, no layout shift.
5. **Ready for native apps.** An OpenAPI contract and stable IDs, so iOS and macOS apps can come later without a rewrite.

## 3. Plaid

Facts below were checked against Plaid's documentation on 2026-12-21 ([billing](https://plaid.com/docs/account/billing/), [OAuth](https://plaid.com/docs/link/oauth/), [Transactions](https://plaid.com/docs/api/products/transactions/), [Link products](https://plaid.com/docs/link/initializing-products/), [update mode](https://plaid.com/docs/link/update-mode/)).

### 3.1 Constraints that shape the design

- **Ten bank logins, for life.** A Trial allows 10 production Items. Removing one does not free a slot. After 10, a paid plan is required.
- **Eligibility.** Trial is for US/Canada Plaid teams created on or after 2026-04-15.
- **History is fixed at first link.** `transactions.days_requested` defaults to 90, has a maximum of 730, and has no effect once Transactions is initialised on an Item. Getting it wrong costs a slot to fix.
- **Included on Trial:** Transactions, Investments, Liabilities, Balance and others. Recurring Transactions and Enrich are *not* on the list, so Budget Buddy detects recurring bills itself. Transactions still carry Plaid's merchant and category fields.
- **OAuth banks** are available on Trial without the registration steps paid plans need. Plaid says Fidelity access may have to be requested again after an upgrade.
- **Redirect URI.** Desktop web works without one. Mobile web needs an HTTPS redirect URI. v1 therefore links banks from a desktop browser only; everything else works on a phone.
- **Consent expires**, typically every 12 months in the US. Update mode renews it and keeps the same access token.
- **Not documented:** when a Trial expires, if ever. The connector interface and local storage mean losing Plaid stops new data but loses nothing.

### 3.2 Protecting the ten slots

These are hard requirements with tests:

1. Every link token sets `transactions.days_requested: 730`. A production link token without it cannot be created.
2. Two link choices, each showing "this uses 1 of 10, N used":
   - **Bank or card:** `products: [transactions]`, `optional_products: [investments, liabilities]`.
   - **Investment account:** `products: [investments]`, `optional_products: [transactions, liabilities]`.
   One login at a bank that also holds investments stays one Item.
3. Prevent duplicates twice. Before Link opens, show existing connections and offer update mode, with account selection on, to repair or add accounts. After Link returns and *before* the token exchange, the server compares institution and account names and masks with existing connections, and asks before continuing. Only one link session runs at a time.
4. A broken or expired connection is always repaired with update mode, never by relinking.
5. Protect the token exchange. Check the database is writable, record an encrypted exchange intent, exchange, then commit the access token (`synchronous = FULL`) before any other work. A crash *before* the exchange is recoverable while the public token lasts (30 minutes). A crash in the instant between Plaid's reply and our commit may lose the slot. Mark that connection unresolved, never relink it automatically, and say what happened.
6. "Disconnect" stops syncing and keeps history. It never calls `/item/remove`. Permanent removal is a separate action that states the slot is not returned.
7. Agents build against the mock and Plaid Sandbox. Production keys exist only in the owner's live deployment.

Slot records are never deleted. The counter covers Items created through this app. Plaid's dashboard is the authority.

### 3.3 Sync

- Poll `/transactions/sync` every 6 hours, on startup if stale, and from a Sync button. Plaid usually updates one to four times a day. Plaid recommends webhooks; v1 omits them because they need a public endpoint, and polling with a saved cursor collects the same changes later.
- After linking, poll more often until `HISTORICAL_UPDATE_COMPLETE`, showing "importing history" meanwhile. Empty early responses are normal.
- One sync at a time per Item, whatever triggered it. Collect every page first, then reconcile, because a pending removal and its posted replacement can arrive on different pages. Commit the data and the new cursor in one transaction, only if the stored cursor is still the one the sync started from. On `TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION`, restart from the first page's cursor. A restored backup catches up by itself.
- Read balances from the free `/accounts/get`. These may be cached, so show "as of". Take a daily snapshot of balances and holdings.
- Read `/item/get` for errors and `consent_expiration_time`. Warn 30 days before expiry.
- **Signs are converted once, at the connector boundary**, per section 5. Nothing past it sees Plaid's signs.
- Holdings are snapshotted from day one because past holdings can't be fetched later.

## 4. Architecture

One Node process in one container.

```text
apps/server          Hono + zod-openapi, REST, /mcp, sync and backup jobs, serves the web build
apps/web             Vite, React 19, TanStack Router and Query, Tailwind 4, shadcn/ui, ECharts
packages/db          Drizzle schema, migrations, FTS5, views
packages/domain      Pure money, budget, recurring, rules and reconciliation logic
packages/connectors  Connector interface, mock, Plaid
openapi/openapi.json Checked-in contract
tools/               Release check, tests of the tools, mutation check
```

Node 24, pnpm (through corepack), TypeScript, `better-sqlite3`, stable Drizzle. Versions are pinned.

### 4.1 Network access without a password

Anyone who can reach the port can see and change everything. That is the chosen trade-off, so reachability is the control:

- The repo's compose file publishes on `127.0.0.1` by default. `BIND_ADDRESS` opens it to a LAN or tailnet. `docs/hosting.md` explains this in the same place and warns against public servers, port forwarding, public reverse proxies and Tailscale Funnel.
- Publish IPv4 only. IPv6 has no NAT and could expose the port to the internet.
- The bind address and the network around it are the boundary. The server also refuses public peer addresses, but only as a best-effort extra: Docker's proxy and Docker Desktop can hide the real source address. Start-up logs a clear warning when bound to `0.0.0.0`.
- **Browser protection still applies.** Without it, any website open on a machine at home could read this data through DNS rebinding or cross-site requests. Accept a `Host` only if it is `localhost`, a private or Tailscale IP, or an exact name in `ALLOWED_HOSTS`. Browser writes need an `Origin` matching scheme, host and port; missing and `null` are refused. `/mcp` is separate: bearer token, no browser origins. GETs never change anything. No CORS, no framing. None of this is visible to the user.
- API responses never include Plaid tokens or secrets. Settings shows whether keys are set, not their values.
- Auth is one middleware seam, so a password can be added later without touching routes.

### 4.2 Storage

One SQLite file, `/data/budget-buddy.db`. Keeping tokens, cursors and transactions together makes every link, sync and backup atomic. Plaid access tokens are AES-256-GCM encrypted and MCP tokens are hashed. Both sit in tables that the API, exports and MCP query layer have no code path to return.

WAL mode, foreign keys on, `BEGIN IMMEDIATE` for writes, no transaction held across a network call.

**Encryption key:** generated on first run at `/data/secret.key` (mode 0600), or supplied as `SECRET_KEY`. It protects copies of the database, not a compromised server.

**Backups:** `VACUUM INTO` daily, right after a bank is linked, and before every migration, written to `/backups`. Keep 7 daily and 4 weekly, counting only the newest backup of each day, plus the last 3 made before a migration. If the database is missing but backups exist, the app refuses to start and says how to restore, instead of starting empty. The key is *not* in the backup. Losing it means relinking every bank and spending slots, so a container command prints it (never the web UI) together with a short check code, which appears nowhere else. Production linking stays locked until the owner re-enters that code to prove the key was saved. If `SECRET_KEY` and the key file differ, `SECRET_KEY` is used, with a warning. A documented restore command is tested in the release gate.

**Upgrades:** migrations run on start after a backup. If one fails, the container exits and leaves the original database untouched.

### 4.3 Docker

- `git clone`, `cp .env.example .env`, `docker compose up -d` reaches a working app. No other tools needed on the host.
- With no Plaid keys, the first screen offers **demo data** or setup steps. Demo data lives in a separate database and can't mix with real data.
- Multi-stage image, non-root user, health check, `amd64` and `arm64`, graceful shutdown. Named volume by default, bind mount supported and documented.
- Configuration: `PLAID_CLIENT_ID`, `PLAID_SECRET`, `PLAID_ENV`, `BIND_ADDRESS`, `PORT` (8420), `ALLOWED_HOSTS`, `TZ`, optional `SECRET_KEY`. The app validates it at start and explains what is wrong in plain words.
- No telemetry. The app's outbound traffic is Plaid, Google when the user connects Gmail (read only, for Venmo's signed emails), plus merchant logos fetched and cached by the server.

## 5. Data and accounting rules

**Conventions.** Money is integer minor units. Outflow is negative, inflow positive. Balances are signed contributions to net worth, so debts are negative. v1 is USD; accounts in other currencies are shown but left out of totals, with a notice. IDs are UUIDv7. A user's own name for an account is stored apart from the bank's, and an account can be closed without losing its history. Synced rows carry `sync_seq` and `deleted_at` for future native clients. Dates from Plaid are calendar dates and never timezone-shifted; `TZ` only decides what "today" is.

**Tables**
- `connections`, `accounts`, `balance_snapshots`, `securities`, `holding_snapshots`, `investment_transactions`
- `provider_transactions` (raw payload, unique per connection and provider ID), `transactions`, `transaction_provider_links`, `transaction_splits`, `transfer_pairs`, `tags`, `transaction_tags`
- `category_groups`, `categories`, `budget_baselines` ("from now on"), `budget_overrides` ("this month only"), rollover start month per category
- `recurrings`, `recurring_occurrences`, `scheduled_charges`, `rules`, `ai_suggestions`, `audit_log`
- `saved_views`, `dashboards`, `dashboard_widgets`

**Signs from Plaid**

| Plaid value | Stored as |
|---|---|
| Transaction and investment-transaction `amount` | Negated |
| Investment `quantity` | Unchanged |
| `balances.current`, bank and investment accounts | Unchanged |
| `balances.current`, credit and loan accounts | Negated |

Convert decimals to cents by rounding, never truncating (`19.99 * 100` is 1998.99… in JavaScript). Net worth is the sum of account `current` balances. Holdings explain an investment account's balance and are never added to it. Each fetch is a complete dated snapshot, not an addition. A missing balance shows as unknown, not zero.

**Transaction types**, first match wins:
1. The user's choice, then a rule.
2. Plaid category ending `CREDIT_CARD_PAYMENT`: `transfer`, on both sides, even if it looks like a recurring bill. An inflow to a loan account is also `transfer`, so a loan payment counts once, on the side that paid it. If Plaid calls the paying side a transfer, it follows rule 7 and waits for an answer.
3. A match to a recurring bill or its expected credit: `regular`.
4. A paired transfer between own accounts: opposite signs, equal amount, different accounts, same currency, within 5 days, at least one side categorised by Plaid as a transfer or card payment. The other side must be a transfer or card payment too, or have no Plaid category or `OTHER`, and no category chosen by the user, a rule or an agent: a purchase or a paycheck never pairs by coincidence. Both sides become `transfer`. Pairs with both sides categorised go first, then the closest dates. A row joins one pair at most.
5. An inflow from the same merchant and account as a purchase in the last 90 days, no larger than that purchase, and not categorised by Plaid as income or a transfer: `regular`, a refund in the purchase's category. Of several purchases, prefer one that counts, then the same amount, then the latest. Several refunds can't take back more than the purchase. A refund of a split purchase is uncategorized and sent to To Review, unless the user chose its category.
6. Plaid `INCOME`: `income`.
8. Plaid `TRANSFER_IN` or `TRANSFER_OUT` with no pair: `transfer`, **and sent to To Review**. Zelle or Venmo rent looks like this, so the app asks "own account, or spending?" and shows the bank’s own text and anyone else it names. On Transactions and in the drawer it offers to do the same next time: unticked, and as a rule for that name, account and direction only. Overview shows the total still unanswered, over all time, money out and in separately, once per transaction at its bank amount. Excluding the transaction itself counts as an answer; marking it reviewed does not. The total links to exactly the transactions in it, reviewed or not, and each still asks in the drawer.
8. Everything else, including mortgage and loan payments: `regular`. An inflow that lands here is sent to To Review, because it lowers spending.

Venmo's own emails fill a Venmo account with one transaction for each payment, on the day it was made. These come right after rule 2: they are `regular`, and never paired unless the user links them. Money received lowers spending in its category, money paid is spending, and one without a category goes to To Review. One that equals a bill's expected credit closes that credit. The bank's line for a payment it funded, or for a transfer from Venmo, is matched by amount and day and is a `transfer`, before any rule but not before the user's own word. The payments count whether or not a bank line is found. The Venmo account has no balance: it is left out of net worth and the Accounts screen.

Categories start from Plaid's own primary (group) and detailed (category) taxonomy, with friendlier names. Users can rename, merge and add.

**A category has one type,** its group's: `regular`, `income` or `transfer`. A new group is for spending unless told otherwise. A group's type can't change, nor a category move between types, while transactions of the old type are filed there.
- **Nobody files a transaction under another type's category,** whether by hand, in bulk, by split, rule, agent or suggestion. Wherever something is filed, the type comes first and only its own categories are offered. In the drawer, the list, To Review and a rule the others are behind "Show all categories", and picking one asks before it changes the type too, since that changes totals.
- **A new type drops a category that no longer fits.** Undo restores both, and so does choosing the old type again straight after.
- **A transfer needs no category,** and is never called uncategorized for lacking one.
- One left out of place, because it was filed before this was so or the bank's later word changed its type, keeps its category and says so until somebody edits it.

**Transactions**
- The bank's original description is immutable. The merchant name is editable.
- Category source is one of user, rule, agent, provider or none. Automation never overwrites a user's choice.
- **Pending to posted.** Plaid decides when a pending row ends. In the transaction that saves the cursor: a `removed` row gets `deleted_at`, and a posted row naming a `pending_transaction_id` replaces that row and keeps the user's edits and any recurring match. If a pending row was removed and a posted one arrived without that link, carry edits over only when exactly one candidate matches: same account and merchant, within 10 days, equal amount or an outflow larger by at most 30% or $5. "30% or $5" means either limit is enough. Otherwise ask in To Review. Totals never depend on this guess.
- **Splits** must sum to the parent. The view emits the children *or* the unsplit parent, never both. If a split transaction's amount later changes, add an uncategorized split for the difference and flag it; a further change adjusts that same split.
- **Spreading** over 3, 6 or 12 months emits one line per month from the transaction's month onward. Each is the amount divided by n, truncated toward zero; the first month takes the remainder. Later lines are dated the 1st. A split transaction spreads each part separately.
- Investment transactions feed investment views only, never spending.

**One analytical view** (`v_ledger_lines`) backs the UI, exports and MCP, so every surface agrees. It includes pending and posted rows, drops voided and deleted ones, keeps uncategorized rows, and exposes two dates:
- `budget_date`, which honours spreading: budgets, pace, category trends.
- `cash_date`, the bank date: cash flow by default, with a toggle.

**Start date.** Set in Settings, off by default. A transaction whose bank date is earlier is hidden: it makes no ledger lines, so it is in no list, search, count, total, budget, report or CSV, and neither is any later month's share of it. Nothing is deleted, and clearing the date brings everything back.
- Balances, transfer and refund matching, recurring bills and learning still read the hidden rows, a link to one still opens it, and the full JSON export keeps it.
- Rollover starts no earlier than the start date's month, and a month is complete only if it began on or after the date.

| Surface | Excluded items | Transfers |
|---|---|---|
| Transactions list | Shown, dimmed | Shown, badged |
| Budgets, pace, Free to Spend | Never counted | Never counted |
| Cash flow | Off by default, toggle | Not counted; unpaired shown |
| Balances and net worth | Always counted | Always counted |

**Formulas.** All use the calendar month, `budget_date`, posted lines, and cents. Pending charges and credits appear first in Transactions, with a separate count and no effect on posted net, budgets, pace, rollover, cash flow or other monetary analytics. Overview links to all pending rows and shows pending USD charges and credits separately. A pending match keeps the expected bill or credit in the budget until it posts. Bank balances are unchanged.
- "Excluded" means the user excluded the transaction, split, category or group.
- Net spend = `-SUM(amount)` over non-excluded `regular` lines. Income and transfers never enter it. Refunds net out.
- Budget for a month = its "this month only" amount if set, otherwise the latest "from now on" amount, otherwise 0.
- Effective budget = budget + rollover in. Rollover in = last month's effective budget − last month's net spend, and is 0 in the category's rollover start month, which defaults to the month rollover is switched on. Earlier months are never read. Resetting rollover moves the start month.
- `B` = effective budget over all non-excluded categories. `S` = non-recurring net spend. `Rp` = net spend matched to recurring bills. `Rr` = what is still expected, net of an expected credit. An occurrence is in `Rp` or `Rr`, never both; a skipped one is in neither. A match closes the occurrence even if the amount differs. An unpaid bill from last month stays in `Rr` for one more month; a late expected credit does not. A match to a deleted transaction makes the bill expected again.
- A category's own budget works the same way: left = effective budget − net spend − its share of `Rr`. A bill or payback without a category goes where the bill's latest charge went. A month that is over counts only its net spend.
- **Paying back overspending.** A category that rolls over and is over its budget says how many months of its budget, from next month on and with nothing else spent, bring it back to 0, using each month's own amount. Not said for a month that is over, when rollover is off, or past ten years.
- **Free to Spend = B − S − Rp − Rr.** Spending in unbudgeted categories reduces it, and the UI says by how much, counting actual spending only.
- **Budgets shows the month as one sum:** net spend + bills still to come − paybacks expected = the month's net; the budget as set, plus or minus what rolled over, less that net = Free to Spend. Spending is one figure, not split into bills, the rest, or what was spread from earlier months. What rolled over is always a line of its own, even at $0. A share left out as its bill is paid lowers the bill to come; it is not a payback.
- **Pace ceiling on day D of N = (B − Rp − Rr) × D / N**, floor 0, rounded down to the cent, compared with cumulative `S`. A category's own pace is worked out the same way, from its own budget, bills and spending.
- **With no budgets, or budgeting off,** Free to Spend is not shown. Show net spending including posted bills against the average of the preceding complete months (3, 6 or 12 in Settings, default 6, fewer if there is less history). Use the same spending and months for Overview’s projection. Scale the average by D / N for pace, floor 0. Round down once, at the end. A month is complete only if the bank history covers its 1st, which may be earlier than the first transaction.

**Worked examples.** These become test fixtures before any schema is written.

| Case | Expected |
|---|---|
| March 10. Budgets: groceries $600, dining $400, rent $1,500. Groceries spent $330, dining refund $25, rent paid $1,500, electric $100 still due, paycheck $5,000 | `S` $305, `Rp` $1,500, `Rr` $100. Free to Spend **$595**. Pace ceiling **$290.32** |
| $2,000 rent paid, $1,000 roommate credit expected | `Rp` $2,000, `Rr` −$1,000. After it arrives: `Rp` $1,000, `Rr` $0 |
| $800 of card purchases in February, $800 card payment on March 1, card side arrives March 3 | February spend $800, March spend $0, on every day |
| $600 budget, rollover starts in March, six earlier months of history. March spend $500, April spend $750, May set to $500 for this month only | Effective: March $600, April $700, May **$450** |
| −$100 spread over 3 months | −$33.34, −$33.33, −$33.33 |
| −$100 split into −$60 and −$40 | Spend $100 |
| Pending −$42 posts as −$50 | Spend $0, then $50, never $92 |
| Checking $2,000, card owes $2,000, brokerage $10,000 holding $9,500 of stock | Net worth $10,000 |
| $1,500 Zelle rent, unpaired | Spend $0 and flagged. After "spending": $1,500 |

**Balances.** Backfill history from posted transactions for checking, savings, cash and cards only, marked as estimated. Investments, loans and property use snapshots only.

**Recurring.** Detected locally from merchant, interval and amount. Clear matches count as recurring at once, so the pace curve makes sense on day one; dismissing one removes it. Uncertain ones wait for a click. Occurrences are expected, matched, skipped or overdue. Price changes are flagged. A shared bill can have an expected credit, such as a roommate's half. That share can instead be left out as the bill is paid: the charge is split, their part is excluded, and no credit is expected.

**Scheduled charges.** A charge somebody knows is coming (a bill's email gives the amount and the day it is debited) can be scheduled by the person or by an agent. It is stored apart from detected bills, with a merchant, an amount in cents, a due date, and optionally an account, a category and a note.
- **Counts at once.** An unmatched charge is in `Rr` for its month, and in its category's budget, like a bill still to come. Like an unpaid bill, one that is late stays in `Rr` for one more month; the alert stays until it is matched or taken back. A matched one is `regular` and counts in `Rp`, never in `S`, unless it is a card payment or somebody called it a transfer: then it arrived, and is no spending.
- **Stands in for a bill.** When it names a tracked bill, or has the same name as exactly one, the bill's nearest unpaid occurrence (within half its interval) is not counted too. Taking the charge back brings the estimate back.
- **Matches by itself.** A charge out from the same merchant (or whose description names it), within the larger of $1 or 3% of the amount, from 5 days before its date to 14 after, on the charge's account if it names one. Closest amount first, then closest date; each side is used once. Anything looser is offered as "might be it" and never applied. A person can say which transaction it was, whatever its name or amount. A match that goes away (voided, removed by the bank) is let go and found again.
- **Never arrived.** More than 3 days after its date with no match, it is *missed*: a banner on Overview, the Scheduled section on Recurring, and a line in the MCP `month_summary`. It stays until matched or taken back.
- **Safe to repeat.** The same merchant, amount and date is one charge. Another from the same merchant within 7 days that is not yet matched is refused, naming the existing one. A date over 14 days back or over a year ahead is refused.
- Every change is audited and can be undone.

**Alerts.** One webhook, set in Settings, is told of a scheduled charge that was missed and of a bank that has been `broken` for 24 hours. A missed charge is held back until its bank (or every bank, if it names no account) has synced after its grace ran out. Each trouble is one saved event, sent at least once with a stable id, tried again for as long as it lasts, and dropped if it passes first. Requests follow Standard Webhooks; the address and the secret are encrypted. Redirects are not followed. Demo data sends nothing.

**Rules.** One ordered list with optional stop. Match on description, merchant, amount, account, type or note, with `NOT` and linear-time regex (`re2js`). Always previewed before applying to history, and undoable as a batch.

**Learning.** Off until turned on in Settings. A small classifier, trained on this server from what the person chose or confirmed, guesses the type and category of every posted row that no person, rule, card payment or matched pair settles.
- **Order:** the person's choice, a rule or an agent, then the classifier, then the bank's category. It starts from the bank's category, and labels pull it away.
- **A guess is a pair.** It guesses the type, then a category of that type, learned only from transactions of that type. A transfer gets no category.
- **Categories count at once,** where the guessed type is what the row already counts as. One it is at least 50% sure of is filed as if the bank had said so, and waits in To Review. Confirming makes it the person's choice, and saves the category that was on their screen, even if another has been guessed since. Otherwise the pair is only offered, and the bank's category stays if it fits.
- **Types are only offered.** A guess of another type never changes a total until a person answers.
- **Contradictions teach nothing.** A category of another type than its transaction is not a label.
- **It never learns from its own guesses,** and it trains again from every label after any change, so an undo is unlearned. Turning it off puts every unconfirmed row back.
- **Seeds are optional.** `packages/db/seed-labels.ts` asks a decision model for first labels and is run by hand only: it sends those transactions to that service. The app itself never does. A seed teaches a tenth of what a person's word does, and a category only where the bank has none.
- `packages/db/backtest-categories.ts` says how often it would have been right, guessing each label from earlier ones only.

## 6. MCP server

Streamable HTTP at `/mcp`, inside the same process.

- Built to be connected to several agents at once: each gets its own named bearer token, created and revoked in Settings with ready-to-paste setup, scoped `read`, `suggest` or `write`. This limits what an agent's MCP tools can do and labels its changes. It is **not** a privacy boundary: the web API has no password, so any process on the network could bypass it.
- **Read:** search transactions, cash flow, budget status, recurring, net worth, holdings, anomalies, and a general query tool with the same filters, grouping and date ranges as saved views.
- **Suggest:** propose categories, which wait in To Review.
- **Write:** categorise, note, tag, mark reviewed, link transfers, schedule, change, take back or reconcile a coming charge, create a rule (dry run first), create a dashboard widget, sync, and undo its own batch.
- **Never:** delete accounts or transactions, change bank amounts or dates, touch credentials, link or remove banks.
- Every write is logged with before and after values. Undo reverts only fields nobody has changed since, and says which ones it skipped. Settings shows an activity feed.

**No raw SQL in v1.** The general query tool covers custom analysis. Raw SQL needs a hard memory limit and a function allowlist to be safe: in tests on Node 24.20 a small read-only query allocated far more memory than its limits allowed, and a view allowlist was bypassed by a CTE with the same name.

## 7. Screens in v1

1. **Overview:** Free to Spend as the budget less all spending and what is still to come (or spending against average until budgets exist), pace curve, To Review, budgets under pressure, upcoming bills, net this month.
2. **Transactions:** instant search, filters with `NOT`, live totals, bulk edit, keyboard triage, detail drawer (merchant, type, category, tags, note) with splits.
3. **Budgets:** groups (each with its type) and categories, what needs a look, the month's sum from spent to left, a category's spending beside its amount, "this month" or "from now on", per-category rollover, off switch.
4. **Recurring:** upcoming and overdue first, then paid, price changes, yearly cost, and the charges scheduled by hand or by an agent, with the ones that never arrived at the top. A bill's form offers spending categories first and the rest behind "Show all categories"; money coming in can be income or somebody paying back their part, so both are offered.
5. **Accounts:** net worth over time, balances with "as of", card utilisation, manual accounts, holdings table with value and cost basis where the bank supplies it.
6. **Cash flow:** any date range, Sankey, category trends, income against spending, click to drill down.
7. **Dashboards:** saved queries shown as bars, line, donut, table or KPI, pinned to your own dashboard. Sankey stays on Cash flow. CSV and PNG export on each.
8. **Rules, Connections, Settings:** rules manager, slot counter and connection health, MCP tokens, agent activity, exports (CSV and full JSON without secrets), backups.

**Search** from any screen finds transactions, categories, accounts and screens.

Usable at phone width throughout. WCAG AA contrast. Works with a keyboard.

## 8. Roadmap

**v1:** everything above.

**v1.1, fast follow**
- **Apple Card:** Plaid doesn't cover it. Monthly CSV import first, then an optional iOS Shortcut that posts each purchase over the LAN or tailnet, matched against the CSV so nothing counts twice.
- **Copilot CSV import:** a manual one-off for older history. It flips Copilot's signs, maps accounts and categories, and imports only rows dated before the first Plaid transaction in that account. Previewed and undoable.

**Later, unordered:** investment performance and benchmarks, savings goals, debt payoff, cash projection, watchlists, more alerts, raw SQL access, free-form dashboard grid, optional password, HTTPS and mobile bank linking, webhooks from Plaid, other providers, receipts, OFX, rebalancing, several currencies, households, native iOS and macOS apps.

## 9. v1 is done when

1. A fresh clone on a machine with only Docker reaches demo data with the three commands in 4.3.
2. A Sandbox bank links, imports, syncs, breaks and is repaired without creating a second Item.
3. Overview, budgets, cash flow, exports and MCP return the same totals for the same query.
4. Backup, wipe and restore bring back data *and* working bank connections, given the saved key.
5. Search takes under 50 ms and Overview under 200 ms on the server with 100,000 transactions.
6. The access rules in 4.1 have passing tests against the running container.
7. The owner's live instance has synced real accounts for 7 days, and its balances match the banks'.

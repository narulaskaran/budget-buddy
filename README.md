# Budget Buddy

A budgeting app for your bank accounts that runs on your own computer or home server.

Link your bank and it tells you where the month stands: "$1,294 free to spend in March, about $92 a day." It sorts your transactions, tracks your budgets and finds your recurring bills. You can also ask your AI agent, "Which subscriptions got more expensive this year?"

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/overview-dark.png">
    <img src="docs/images/overview-light.png" alt="The Overview on made-up data: what is free to spend, spending pace, transactions to review and budgets under pressure" width="75%">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/overview-phone-dark.png">
    <img src="docs/images/overview-phone-light.png" alt="The same Overview on a phone" width="22%">
  </picture>
</p>

## Start it

You need [Docker](https://docs.docker.com/get-started/get-docker/).

```sh
git clone https://github.com/narulaskaran/budget-buddy.git
cd budget-buddy
cp .env.example .env
docker compose up -d
```

The first start takes a few minutes. Then open http://localhost:8420. To get the right "today", set `TZ` in `.env` to your time zone, such as `America/New_York`, and run the last command again.

**Just looking?** Choose **Look around with demo data**. It uses a made-up household, kept apart from your own data.

## Connect your bank

Budget Buddy reads your accounts through [Plaid](https://plaid.com), using your own free trial account (US and Canada).

1. Sign up at [dashboard.plaid.com](https://dashboard.plaid.com) and find your client ID and production secret under **Developers**, then **Keys**.
2. Set these in `.env`, then run `docker compose up -d`:

   ```sh
   PLAID_ENV=production
   PLAID_CLIENT_ID=your client ID
   PLAID_SECRET=your production secret
   ```

3. In a desktop browser, open **Connections** and choose **Connect a bank**. The app first has you save your encryption key. **If you lose it, you have to link every bank again.**

The trial covers ten bank logins **for life**, and removing one doesn't give it back. The [connections guide](docs/connections.md) has the details, and shows how to add names and notes to Venmo payments.

## Connect your agent

Open **Settings**, then **Agents**, then **Add an agent**. Choose whether it may read, suggest or make changes, and copy the setup for Claude Code, Codex, Cursor or another MCP client.

Then try: _"What did I spend on groceries in each of the last six months?"_

The [agent guide](docs/mcp.md) lists everything it can do.

## Good to know

- **There is no password.** Only your own computer can open the app at first. Never put it on the public internet.
- **Your data stays with you** in one SQLite file, backed up daily. An agent you connect may share what it reads with the company that runs its model. See [privacy](docs/privacy.md).
- **It can't move money.** It only reads from your banks.
- **Totals are in US dollars,** and Apple Card isn't supported.
- **Phone access, settings, backups and updates** are in the [hosting guide](docs/hosting.md).

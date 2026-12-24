# Budget Buddy

Your money, on your own server. Budget Buddy brings in your bank accounts through [Plaid](https://plaid.com), works out what is free to spend this month, and lets your own AI agents answer questions about it. Nothing leaves the machine except the requests to Plaid and, if you connect it, to your own Gmail. [Privacy](docs/privacy.md) has the details.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/overview-dark.png">
  <img alt="The Overview on made-up data: free to spend this month, spending against an even pace, payments to review, budgets under pressure and bills coming up" src="docs/images/overview-light.png">
</picture>

- **Overview** answers one question: am I okay this month?
- **Transactions** with search, filters, splits, tags, notes, rules and a review queue. Every change can be undone
- **Budgets** with rollover, for one month or from now on
- **Learning**, if you turn it on: it files new transactions the way you do, on your own server, and you confirm each with one key
- **Recurring** bills, subscriptions and pay, found by themselves, with price rises pointed out
- **Accounts**, net worth over time and investments
- **Cash flow**, saved views and **dashboards** you put together yourself
- **An MCP server**, so Claude, Codex, Cursor and others can ask, suggest or make signed, undoable changes

It runs as one container with one SQLite file, on `amd64` and `arm64`.

## Try it

You need Git and Docker with Compose. No bank and no keys.

```sh
git clone https://github.com/narulaskaran/budget-buddy.git && cd budget-buddy
cp .env.example .env
docker compose up -d
```

Open [localhost:8420](http://localhost:8420) and choose **Look around with demo data**. The made-up household has its own database and never mixes with yours. One click leaves it.

The first start builds the image, which takes a few minutes. If the page doesn't open, `docker compose ps` should say `healthy`, and `docker compose logs app` ends with one sentence that names the setting to fix.

## Settings

They live in `.env`. Run `docker compose up -d` after a change. All are optional.

| Setting                                        | What it does                                                                                              |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `TZ`                                           | Your time zone, such as `America/New_York`. Decides which day "today" is. Set this first                  |
| `PORT`                                         | The port on your machine. `8420` if empty                                                                 |
| `BIND_ADDRESS`                                 | The IPv4 address it answers on. `127.0.0.1`, only this machine, if empty                                  |
| `ALLOWED_HOSTS`                                | Names you open it by, other than `localhost` and private addresses, separated by commas                   |
| `APP_ORIGIN`                                   | The address in the browser, such as `https://budget.example`, if your own proxy adds HTTPS                |
| `PLAID_ENV`, `PLAID_CLIENT_ID`, `PLAID_SECRET` | Your Plaid keys, below                                                                                    |
| `SECRET_KEY`                                   | An encryption key of your own instead of the one made at first start                                      |
| `DATA_MODE`                                    | `demo` keeps the server on made-up data                                                                   |
| `DATA_VOLUME`, `BACKUP_VOLUME`                 | Folders to use instead of Docker's volumes, as absolute paths. Make both writable by user 1000 beforehand |

## Connect your banks

Plaid's free trial covers ten bank logins, **for life**: removing one doesn't give it back. Budget Buddy counts them, asks for the full two years of history each time, and repairs a broken login without using another. The trial is for Plaid teams in the US and Canada.

1. Sign up at [dashboard.plaid.com](https://dashboard.plaid.com), open **Developers**, then **Keys**, and copy the client ID and the **production** secret. To practice with fake banks first, use the sandbox secret and `PLAID_ENV=sandbox`.
2. Put them in `.env` and run `docker compose up -d`:

   ```sh
   PLAID_ENV=production
   PLAID_CLIENT_ID=your client ID
   PLAID_SECRET=your production secret
   ```

3. Save the encryption key. It protects your bank logins in the database and its backups, and **losing it means linking every bank again**. Run this in a terminal only you can see:

   ```sh
   docker compose exec app node apps/server/src/index.ts key
   ```

   Keep the first line in a password manager, apart from your backups. The second line is a short check code.

4. Open **Connections** in a desktop browser, choose **Connect a bank**, type the check code once, and sign in to your bank in Plaid's window. Linking needs a desktop browser; everything else works on a phone.

New transactions arrive every six hours, or when you press Sync.

## Venmo

Your bank only says "Venmo". Connect Gmail from **Connections** and Budget Buddy reads Venmo's own emails, to show who each payment was with and what it was for, for past transactions too. It asks Google for reading only, searches only for emails from Venmo that carry its signature, and keeps just the person, the amount, the note and the time.

Each payment becomes a transaction of its own in a **Venmo** account, on the day it was made, whether the money came from your bank or your Venmo balance. The line at your bank that only moves the money is a transfer and doesn't count; open it to see the payments behind it. What friends pay back lowers your spending in the category it was for, and a category you pick for a payment also goes to others with the same note. The account has no balance and isn't part of your net worth. If someone pays you a fixed share of a bill, set it as the bill's expected credit under **Recurring**.

1. In [Google Cloud](https://console.cloud.google.com/), choose or make a project and turn on the **Gmail API**.
2. Under **Google Auth Platform**, publish the app. While it is in testing, Google signs you out every seven days.
3. Create a client of the type **Desktop app** and download its file.
4. In **Connections**, choose **Connect Gmail**, pick that file, and follow the two steps. Google warns that it hasn't verified the app: it is your own.

Your Google keys are encrypted in the database like the bank ones, and **Disconnect** ends them at Google too.

## Open it to your home network

**There is no password. Anyone who can reach the port can see and change everything.** As it comes, only the machine it runs on can.

To use it from your phone or laptop, set `BIND_ADDRESS` to the server's own address on your home network or on [Tailscale](https://tailscale.com), then run `docker compose up -d` and open `http://that-address:8420`. `0.0.0.0` answers on every IPv4 address the machine has. To open it by a name, add the name to `ALLOWED_HOSTS`.

**Never put it on the internet:** no port forwarding, public server, public reverse proxy or Tailscale Funnel. The app turns away public addresses and other websites where it can see them, but Docker can hide where a visitor comes from, so the network is the real boundary. It listens on IPv4 only, and its `X-Forwarded-*` headers are ignored.

## Connect your agents

In **Settings**, then **Agents**, add an agent, choose whether it may read, suggest or change, and copy the setup shown for Claude Code, Codex, Cursor or any other MCP client. [Connect your agents](docs/mcp.md) has the details and the tools.

Budget Buddy can also speak first. In **Settings**, then **Alerts**, add a webhook to hear when a charge you scheduled never arrives or a bank stops answering. [Alerts to a webhook](docs/webhooks.md) describes the messages.

## Update

```sh
docker compose exec -T app node apps/server/src/index.ts backup && git pull && docker compose up -d --build
```

The first part makes a backup. The app also saves the database as it was before every upgrade, and if an upgrade fails, it stops and leaves that database untouched.

## Back up and restore

The app checks for today's backup at startup and every hour, and saves one if missing. Settings lists the copies, with a button to make one now. It keeps the newest copy from each of seven days, four older weekly copies and separate copies of the original database from the last three upgrades. The bank tokens are encrypted. Protect backups because other financial data is readable.

To take a backup and copy it off the host, set `BACKUP_DEST` to a writable directory on a mounted external drive. This writes a new file owned by your host user with owner-only permissions. Use a new destination directory each time.

```sh
umask 077
mkdir -p "${BACKUP_DEST:?Set BACKUP_DEST to an external directory}"
file=$(docker compose exec -T app node apps/server/src/index.ts backup)
docker compose exec -T app cat "$file" > "$BACKUP_DEST/budget-buddy.db"
chmod 600 "$BACKUP_DEST/budget-buddy.db"
```

To restore, mount that drive and set `BACKUP_DEST` to the same directory. If the original key file is gone, first set `SECRET_KEY` in `.env` to the saved first line. Stop the app and copy the file back as container user 1000 with mode 0600.

```sh
docker compose stop app
docker compose run --rm -T --user 1000:1000 app sh -ec 'umask 077; cat > /backups/incoming.tmp; mv /backups/incoming.tmp /backups/incoming.db' < "${BACKUP_DEST:?}/budget-buddy.db"
docker compose run --rm app node apps/server/src/index.ts restore /backups/incoming.db
```

For a backup already in the volume, use its full path under `/backups/budget-buddy.db/` in the restore command. Restore checks integrity and the key first, then saves the previous database alongside it in `/data` with a `.before-` suffix. Keep any matching WAL file with that copy. Only after restore succeeds, restart with

```sh
docker compose up -d
```

If the database is missing but backups exist, startup stops. Restore one as above. To deliberately start empty instead, run the following only when you no longer need the old connections. This refuses to replace an existing database. **Before starting fresh, copy your old backups and key elsewhere.** After a fresh start, the normal backup schedule replaces those older copies.

```sh
docker compose run --rm app node apps/server/src/index.ts start-fresh
docker compose up -d
```

Avoid `docker compose down -v` because it deletes named volumes, including backups.

## Take your data out

Settings has two downloads: transactions as CSV, and everything as JSON. [Exports](docs/exports.md) describes both.

## What it doesn't do

- No password and no accounts for several people. Whoever reaches it sees it all
- No moving money. It only reads from your banks
- Totals are in US dollars. Accounts in other currencies are shown but left out
- No Apple Card, which Plaid doesn't cover, and no import from other apps yet
- No phone app. The web app fits a phone

## Develop

Use Node 24 with Corepack.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm exec playwright install chromium --only-shell
corepack pnpm check:full
DATA_MODE=demo corepack pnpm start
```

[SPEC.md](SPEC.md) says what it does and why, [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) how it looks, and [AGENTS.md](AGENTS.md) how to work on it.

[MIT license](LICENSE). The fonts have [their own](apps/web/public/fonts).

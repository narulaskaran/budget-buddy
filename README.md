# Budget Buddy

Self-hosted finance app under construction. This scaffold serves a placeholder and a JSON health check. No bank credentials are needed.

## Run with Docker Compose

From a fresh clone with Docker and Compose installed, run

```sh
cp .env.example .env
docker compose up -d
```

Open [Budget Buddy](http://127.0.0.1:8420/) or [check health](http://127.0.0.1:8420/healthz). Stop with `docker compose down`.

**There is no password. Anyone who reaches the port can use the app.** Keep the default IPv4 loopback binding. For trusted LAN or Tailscale access only, set `BIND_ADDRESS` in `.env` to the specific private IPv4 address. `0.0.0.0` publishes on every IPv4 interface. Change `PORT` to select another host port, then rerun Compose. Never expose this service through IPv6, public servers, port forwarding, public reverse proxies or Tailscale Funnel.

Compose uses named volumes for `/data` and `/backups`. For bind mounts, set `DATA_VOLUME` and `BACKUP_VOLUME` to absolute directory paths in `.env` and make both writable by container UID 1000.

## Develop

Use Node 24 with Corepack. Run `corepack pnpm install --frozen-lockfile`, then `corepack pnpm exec playwright install chromium --only-shell`. Run `corepack pnpm check:full` to build and test, then `corepack pnpm start` to serve the build locally. See [agent instructions](AGENTS.md) for the other gates.

## Save the encryption key

After the first start, run these commands in a private terminal.

```sh
docker compose exec app node apps/server/src/index.ts key
docker compose exec app node apps/server/src/index.ts check-code
```

Save the first result in a password manager, separately from the backups. The second is a short code to confirm you saved the key. The code alone cannot restore your connections. Losing the key can cost you bank connection slots.

By default the app creates `/data/secret.key` with owner-only access. To supply a key yourself, set `SECRET_KEY` in `.env` to 32 random bytes encoded as standard base64. Keep the same key for the life of the database. Bank tokens are encrypted. The rest of your financial data is readable in a backup, so protect the backup files too.

## Back up and restore

The server saves a copy on startup, daily and before upgrades. It keeps seven daily and four weekly copies. To save an extra copy and see the files, run

```sh
docker compose exec app node apps/server/src/index.ts backup
docker compose exec app ls /backups/budget-buddy.db
```

Keep copies outside the Docker host. To restore, put the backup in the backup volume and replace `FILE.db` below with its name. If the original key file is gone, first put the saved key in `SECRET_KEY` in `.env`.

```sh
docker compose stop app
docker compose run --rm app node apps/server/src/index.ts restore /backups/budget-buddy.db/FILE.db
docker compose up -d
```

Restart only after the restore succeeds. Restore checks the file and key first and saves the previous database alongside it in `/data` with a `.before-` suffix. Keep any matching WAL file with that copy. Avoid `docker compose down -v` because it deletes named volumes, including backups.

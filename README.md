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

The server accepts a `Host` of `localhost`, a private or Tailscale address, or an exact name in `ALLOWED_HOSTS`. If you put your own HTTPS reverse proxy in front, add that name to `ALLOWED_HOSTS` and set `APP_ORIGIN` to the browser origin, for example `https://budget.example`. The app does not trust `X-Forwarded-*` headers.

Compose uses named volumes for `/data` and `/backups`. For bind mounts, set `DATA_VOLUME` and `BACKUP_VOLUME` to absolute directory paths in `.env` and make both writable by container UID 1000.

## Develop

Use Node 24 with Corepack. Run `corepack pnpm install --frozen-lockfile`, then `corepack pnpm exec playwright install chromium --only-shell`. Run `corepack pnpm check:full` to build and test, then `corepack pnpm start` to serve the build locally. See [agent instructions](AGENTS.md) for the other gates.

## Save the encryption key

After first startup run this command in a private terminal.

```sh
docker compose exec app node apps/server/src/index.ts key
```

Save the first line in a password manager, separately from backups. The second line gives a short check code to confirm you saved the key. The code alone cannot restore bank connections. Losing the key can cost you connection slots.

By default the app creates `/data/secret.key` with owner-only access. To supply a key yourself, set `SECRET_KEY` in `.env` to 32 random bytes encoded as standard base64. It takes precedence over a different key file and the app prints a warning. Keep the same key for the life of the database.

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

If the database is missing but backups exist, startup stops. Restore as above. To deliberately start empty instead, run the following only when you no longer need the old connections. This refuses to replace an existing database. **Before starting fresh, copy your old backups and key elsewhere.** After a fresh start, the normal backup schedule replaces those older copies.

```sh
docker compose run --rm app node apps/server/src/index.ts start-fresh
docker compose up -d
```

Avoid `docker compose down -v` because it deletes named volumes, including backups.

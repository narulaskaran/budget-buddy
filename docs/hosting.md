# Hosting

## Settings

They live in `.env`, next to `docker-compose.yml`. Run `docker compose up -d` after a change. All are optional.

| Setting                                        | What it does                                                                                              |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `TZ`                                           | Your time zone, such as `America/New_York`. Decides which day "today" is. Set this first                  |
| `PORT`                                         | The port on your machine. `8420` if empty                                                                 |
| `BIND_ADDRESS`                                 | The IPv4 address it answers on. `127.0.0.1`, only this machine, if empty                                  |
| `ALLOWED_HOSTS`                                | Names you open it by, other than `localhost` and private addresses, separated by commas                   |
| `APP_ORIGIN`                                   | The address in the browser, such as `https://budget.example`, if your own proxy adds HTTPS                |
| `PLAID_ENV`, `PLAID_CLIENT_ID`, `PLAID_SECRET` | Your Plaid keys. See [Connections](connections.md)                                                        |
| `SECRET_KEY`                                   | An encryption key of your own instead of the one made at first start                                      |
| `DATA_MODE`                                    | `demo` keeps the server on made-up data                                                                   |
| `DATA_VOLUME`, `BACKUP_VOLUME`                 | Folders to use instead of Docker's volumes, as absolute paths. Make both writable by user 1000 beforehand |

## Open it to your home network

**There is no password. Anyone who can reach the port can see and change everything.** As it comes, only the machine it runs on can.

To use it from your phone or laptop, set `BIND_ADDRESS` to the server's own address on your home network or on [Tailscale](https://tailscale.com), then run `docker compose up -d` and open `http://that-address:8420`. `0.0.0.0` answers on every IPv4 address the machine has. To open it by a name, add the name to `ALLOWED_HOSTS`.

**Never put it on the internet:** no port forwarding, public server, public reverse proxy or Tailscale Funnel. The app turns away public addresses and other websites where it can see them, but Docker can hide where a visitor comes from, so the network is the real boundary. It listens on IPv4 only, and its `X-Forwarded-*` headers are ignored.

## If the page doesn't open

The first start builds the image, which takes a few minutes. After that, `docker compose ps` should say `healthy`. If it doesn't, `docker compose logs app` ends with one sentence that names the setting to fix.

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

To restore, mount that drive and set `BACKUP_DEST` to the same directory. If the original key file is gone, first set `SECRET_KEY` in `.env` to the key you saved when you [connected your bank](connections.md). Stop the app and copy the file back as container user 1000 with mode 0600.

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

## Exports and alerts

Settings has two downloads: transactions as CSV, and everything as JSON. [Exports](exports.md) describes both. Under **Alerts** you can add a [webhook](webhooks.md) to hear when a charge you scheduled never arrives or a bank stops answering.

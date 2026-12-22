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

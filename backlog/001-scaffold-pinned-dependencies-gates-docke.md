---
id: 1
title: 'Scaffold, pinned dependencies, gates, Dockerfile and compose, `AGENTS.md`'
state: ready
depends: []
builder:
verifier:
commit:
---

## Acceptance

- `git clone`, `cp .env.example .env`, `docker compose up -d` serves a page and a healthy `/healthz` on a machine with only Docker
- `pnpm check:fast`, `check:full` and `check:release` exist, pass, and fail when a test, type, lint or container check fails
- Compose publishes IPv4 on `127.0.0.1` by default, honouring `BIND_ADDRESS` and `PORT`
- Image is multi-stage, runs as non-root, has a health check and stops cleanly
- `better-sqlite3` loads inside the image
- Playwright runs one smoke test against the built app

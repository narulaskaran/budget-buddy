---
id: 6
title: 'Connector interface, mock data, API skeleton, access rules'
state: ready
depends: [1, 4]
builder:
verifier:
commit:
---

## Acceptance

- The SPEC 4.1 access rules pass against the running container
- Mock data is deterministic and covers every case in FACTORY.md section 5
- The server returns the web app for its client routes, so reloading `/budgets` works, while unknown API and asset paths still give 404. The workaround in `e2e/support/app.ts` is removed

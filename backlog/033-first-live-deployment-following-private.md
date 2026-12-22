---
id: 33
title: 'First live deployment, following private notes kept outside the repo'
state: active
depends: [31, 32]
builder:
verifier:
commit:
---

## Acceptance

- Set up from the README on the owner's machine, following the private notes, with the owner's keys supplied through a private prompt
- Health check, a backup and a trial restore pass before the first bank is linked. The check code is entered by the owner
- The app is reachable from the home network and the tailnet and from nowhere else, tested from outside the container
- Updating from a new `main` is one documented command that backs up first
- Seven days of syncing with balances matching the banks' is the owner's to confirm

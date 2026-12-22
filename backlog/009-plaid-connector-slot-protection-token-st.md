---
id: 9
title: 'Plaid connector, slot protection, token storage'
state: ready
depends: [8]
builder:
verifier:
commit:
---

## Acceptance

_The orchestrator writes these from SPEC.md before dispatch._
- `days_requested: 730` is also sent on the first `/transactions/sync`, because Plaid falls back to 90 days when transactions weren't set up at link time
- Plaid says not to send product settings in update mode, while SPEC 3.2 asks for 730 days on every link token. Try both in Sandbox, use what works, and correct the spec if needed. Repair can't change an existing connection's history either way
- An expired consent arrives as `ITEM_LOGIN_REQUIRED` with reason `OAUTH_CONSENT_EXPIRED` and is reported as expired consent
- Several lots of one security are added up

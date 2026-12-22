---
id: 9
title: 'Plaid connector, slot protection, token storage'
state: merged
depends: [8]
builder: claude-sonnet-5-5
verifier: gemini-4-neon
commit: 7b83148ff5ead53e1c894843b43920e96baeb212
---

## Acceptance

- Area: `packages/connectors` for the Plaid connector, `apps/server` and `packages/db` for linking and slots. Plaid is called with plain `fetch` or its official client, whichever is smaller; the choice is explained
- The contract tests from item 35 pass against recorded Sandbox responses with tokens removed. Live Sandbox tests run only when Sandbox keys are present, and never in a gate
- Every rule in SPEC 3.2 has a test. A production link token without 730 days can't be created, whatever the caller does
- Before Link opens, existing connections are listed with a repair choice. After it returns and before the exchange, a likely duplicate (same institution, and account names or masks) stops and asks
- One link session at a time, with an expiry, so an abandoned one doesn't block the next
- The exchange follows SPEC 3.2 rule 5. Killing the process at each step proves it: before the exchange it recovers, after an unclear reply the connection is marked unresolved, never relinked automatically, and says what happened
- Slots: each Item created counts, for life. The count never goes down. Rows can't be deleted. Sandbox Items don't count towards the ten
- Disconnect keeps history and doesn't call Plaid. Permanent removal is a separate route that needs the connection's name typed in, and says the slot is not returned
- Production linking is locked until the owner has entered the key's check code
- Repair uses update mode with account selection, keeps the access token and the connection, and picks up added accounts
- Each Plaid error becomes one of the interface's failure kinds. Plaid's own text and request ID are logged; the token never is
- Rate limits and outages back off. Nothing retries an exchange
- `days_requested: 730` is also sent on the first `/transactions/sync`, because Plaid falls back to 90 days when transactions weren't set up at link time
- Plaid says not to send product settings in update mode, while SPEC 3.2 asks for 730 days on every link token. Try both in Sandbox, use what works, and correct the spec if needed. Repair can't change an existing connection's history either way
- An expired consent arrives as `ITEM_LOGIN_REQUIRED` with reason `OAUTH_CONSENT_EXPIRED` and is reported as expired consent
- Several lots of one security are added up

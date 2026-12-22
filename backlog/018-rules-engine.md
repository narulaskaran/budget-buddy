---
id: 18
title: 'Rules engine'
state: merged
depends: [11]
builder: claude-sonnet-5-6
verifier: gemini-4-neon
commit: 9de5808190fdc6b64d657a4db2438448662a2176
---

## Acceptance

- Area: pure rule logic in `packages/domain`, storage and routes in `packages/db` and `apps/server`. Follows "Adding a route"
- Conditions on description, merchant, amount, amount range, direction, account, type and note, joined by all or any, each with "not". Operators: is, contains, starts with, matches (regular expressions through `re2js`, so no pattern can hang the server)
- Actions: set category, type, merchant name, tags, note, excluded, reviewed. Rules run in order and can stop the ones after
- Never overrides a choice of the user. A later rule wins over an earlier one unless that one stops. Clearing a user's choice brings the rule's result back
- Runs on new and changed transactions inside the sync's own transaction, and before typing. Tested through a real sync
- Preview: how many would change, a sample with before and after, and how many are protected by the user's choices. Applying to history changes exactly what the preview said, or is refused if data has changed. It undoes as one batch
- Remembered answers from item 11 are ordinary rules and work as stored
- Create, edit, reorder, switch off and delete. Impossible or empty rules get a clear error. A rule whose category or account is gone is switched off and says why
- 50 rules on 100,000 transactions preview in under a second; a 100-row sync spends under 20 ms on rules

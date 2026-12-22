---
id: 38
title: 'Clean-up after the money model'
state: merged
depends: [8, 11, 14, 16, 20, 21, 50]
builder: claude-opus-5-6
verifier: gemini-4-neon
commit: 3fde3bf5eb4b68c2798cbdd3a01a92763fcd5b3a
---

## Acceptance

Small notes from reviews, done together in one sitting. Anything that turns out to need more than a few lines is dropped or gets its own item.

- Undoing the removal of a hand-linked transfer pair links it again, also when the two sides paired by themselves in between
- `ledgerRows`, `monthTotals` and `categoryTotals` refuse a malformed month or date
- Typing skips the pairing query when no changed row can pair
- The mutation check says so when its baseline ran out of memory, and the factory's gate record includes the providers list
- Holdings of an account in another currency show that currency, not `$`
- Demo: a clock set back, a failed switch to demo that leaves the lock, and leftover `building-*` folders are handled. `docker-compose.yml` passes `DATA_MODE` on
- A bill paid every second month isn't read as monthly
- The test that a timed-out mutation check stops its children waits for the child instead of 1.2 seconds

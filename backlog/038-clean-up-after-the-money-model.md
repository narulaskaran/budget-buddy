---
id: 38
title: 'Clean-up after the money model'
state: ready
depends: [8, 11, 14, 16, 20]
builder:
verifier:
commit:
---

## Acceptance

Small notes from reviews, done together in one sitting. Anything that turns out to need more than a few lines is dropped or gets its own item.

- Undoing the removal of a hand-linked transfer pair links it again, also when the two sides paired by themselves in between
- `ledgerRows`, `monthTotals` and `categoryTotals` refuse a malformed month or date
- Typing skips the pairing query when no changed row can pair
- The mutation check says so when its baseline ran out of memory, and the factory's gate record includes the providers list
- `check:fast` takes under 15 seconds again

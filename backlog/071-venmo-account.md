---
id: 71
title: "Give Venmo its own account"
state: merged
depends: [70]
builder: claude-opus-5-6
verifier: none
commit: 1a35a9a1a219040b587b99ded112feb6b044b57d
---

## Acceptance

- Each payment sent or received in a Venmo email is its own transaction in a Venmo account, on the day it was paid, named for the person, with the note and the app's category guess
- Money moving between Venmo and the bank is a transfer: it counts as neither spending nor income, and needs no review. The bank line lists the payments behind it, and each opens its own transaction
- A payment the bank paid for shows as two entries, the transfer and the payment
- A payment counts whether or not its bank line is known
- What the user already said about a bank line (category, name, note, tags, splits, left out, a paid bill) moves to its payment. The user's own type on a bank line still wins
- Upgrading turns the splits the app made into payments, keeps the categories found for them, and counts nothing twice
- The Venmo balance is an estimate from the emails, and carries on from a balance the user types in

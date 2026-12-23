---
id: 69
title: "Net Venmo paybacks against what they pay back"
state: merged
depends: [68]
builder: claude-opus-5-6
verifier: none
commit: 7e376b1a96a039f3bc22e10c6a58f12e74a0c041
---

## Acceptance

- A bank line known to be a Venmo payment is spending, or lowers it. It is no longer a transfer someone has to explain, and is never paired with a transfer of the same size
- A transfer from Venmo to the bank is split into the payments it is made of. Money received lowers spending in its own category, money paid from the Venmo balance is spending, and each counts on the day it was paid. What can't be explained is left out of totals
- A payment's category comes from, in order: what the user picked for it or for the same note, the bill whose expected credit it equals, the shop its note names, and words in the note. One that nothing explains has no category and is sent to To Review
- A payment that is a bill's expected credit closes that credit by the day it was paid, even when it reached the bank with others. Only that part counts as recurring
- Each part's category can be picked where the payment is shown. A split the user made or removed is theirs, and is never replaced
- Taking a match back takes its split and category back
- SQL and the domain agree on all of it, and running a sync again changes nothing

---
id: 62
title: "Mark a row reviewed without opening it"
state: merged
depends: [60]
builder: claude-opus-5-6
verifier: none
commit: 3b7ef7cab7befea959c8ac4bd39eb79cdfabdbaf
---

## Acceptance

- Every row waiting for review has a button that marks it reviewed in place, in the review pile and in the full list, on a phone too
- The amounts stay in one column. The rest of the row still opens the transaction
- By keyboard, focus moves on to the next row's button. Undo works as for any change

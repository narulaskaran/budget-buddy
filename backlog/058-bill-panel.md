---
id: 58
title: "A clearer bill panel that says which account paid"
state: active
depends: [57]
builder:
verifier:
commit:
---

## Acceptance

- A bill says which account pays it, and each of its charges names its own account
- A charge opens its transaction
- The panel leads with the amount, what comes next and the account. Bars show only when the charges on screen differ, and the form waits behind Edit
- Every change that could be made before still can, with Undo

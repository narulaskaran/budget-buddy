---
id: 58
title: "A clearer bill panel that says which account paid"
state: merged
depends: [57]
builder: claude-opus-5-6
verifier: gemini-4-neon
commit: 190adb8e4da0a5d029b1fa8754b2a3ba2fdd9e5d
---

## Acceptance

- A bill says which account pays it, and each of its charges names its own account
- A charge opens its transaction
- The panel leads with the amount, what comes next and the account. Bars show only when the charges on screen differ, and the form waits behind Edit
- Every change that could be made before still can, with Undo

---
id: 67
title: "Know a Venmo payment that was still pending"
state: active
depends: [66]
builder:
verifier:
commit:
---

## Acceptance

- A payment you sent is read when Venmo's email says it is pending: the bank still takes the money, and no second email follows
- One that failed or was declined is still ignored, and so is money coming in that hasn't arrived
- After the update the past emails are read once more, so that payments passed over before are found. What is already known stays as it is

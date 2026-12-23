---
id: 67
title: "Know a Venmo payment that was still pending"
state: merged
depends: [66]
builder: claude-opus-5-6
verifier: none
commit: 251b2f88e3e2fe80c436f13a0867220a3d62f5aa
---

## Acceptance

- A payment you sent is read when Venmo's email says it is pending: the bank still takes the money, and no second email follows
- One that failed or was declined is still ignored, and so is money coming in that hasn't arrived
- After the update the past emails are read once more, so that payments passed over before are found. What is already known stays as it is

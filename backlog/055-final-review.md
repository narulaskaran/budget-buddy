---
id: 55
title: 'Fix what the final review found'
state: active
depends: [32]
builder:
verifier:
commit:
---

## Acceptance

- Two reviewers went over the whole product: one for money, data safety and speed, one as the person using it every day. Each finding is fixed with a test where one can fail, or consciously left
- The copy that a restore sets aside is readable by its owner only
- The version is 1.0.0

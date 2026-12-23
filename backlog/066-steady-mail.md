---
id: 66
title: "Read a long past of emails at a pace Google allows"
state: active
depends: [65]
builder:
verifier:
commit:
---

## Acceptance

- Hundreds of past Venmo emails are read in one go within Gmail's limit for each user: 6,000 units a minute, 60 for a full email
- When Google says to slow down, or fails for a moment, the same request is tried again after a growing wait. Signing in doesn't wait
- Disconnecting and stopping end a wait at once
- The log gives Google's status code for a failure, and nothing from an email or a key

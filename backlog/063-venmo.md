---
id: 63
title: "Who and what a Venmo payment was for"
state: active
depends: [62]
builder:
verifier:
commit:
---

## Acceptance

- Gmail is connected from Connections with read-only access, through the user's own Google client. The keys are encrypted like a bank's, and it can be disconnected
- Only mail from Venmo that Venmo signed is searched for and read. No email is stored, only who, how much, the note and when
- A payment made from the bank is matched to its bank line by amount and date, and the line shows the person and the note. When more than one could match, the app asks
- A transfer to the bank lists the payments received that it is made of
- What the user set by hand is never replaced. Rules can look for the person and the note
- Past payments are filled in on connecting, and new ones after that without being asked
- Tests use made-up emails and never reach Google

---
id: 68
title: "Count only your part of a shared bill"
state: merged
depends: [67]
builder: claude-opus-5-6
verifier: none
commit: 3db4609ad92a510dd76d86f2547b58c229561b38
---

## Acceptance

- A bill with a roommate's share can leave that share out of spending as soon as the bill is paid, however and whenever the money comes back
- Switching it on splits the bill's paid charges of the same amount into your part and theirs, left out. New charges are split as they arrive. One Undo takes it all back
- A charge whose split you removed or changed is never split again by itself
- No separate payment is expected for a share left out: before the bill is paid it lowers what is still to come, and after that it is gone. A deposit of the same size is not counted against the bill too
- Venmo's emails are checked once an hour

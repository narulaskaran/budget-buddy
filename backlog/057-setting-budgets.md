---
id: 57
title: 'Setting a first budget never gets stuck'
state: merged
depends: [56]
builder: claude-opus-5-6
verifier: gemini-4-neon
commit: 3d38fd646bb27c9cbcf9a99af38bd1646fed25f7
---

## Acceptance

- Under "Review suggested budgets", a suggestion left blank is skipped, and the screen says so. Apply is off only when an amount can't be read or nothing is left to set
- An amount may be typed or pasted with a dollar sign in front
- Enter saves a budget in the edit drawer, under the same rules as the button

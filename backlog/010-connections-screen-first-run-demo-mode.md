---
id: 10
title: 'Connections screen, first run, demo mode'
state: merged
depends: [7, 9, 50]
builder: claude-opus-5-6
verifier: gemini-4-neon
commit: a092d8fddb9af4d5e11e3fe75ac401389cf28e60
---

## Acceptance

- Built from the components in `DESIGN_SYSTEM.md` section 8 and meets its rubric at 360, 768, 1024 and 1440 px, dark and light. Loading, empty, filtered-to-nothing and failed states are designed
- Data comes through the typed client and TanStack Query. Changes show at once, go back with a message if the server refuses, and offer Undo. Nothing jumps when data arrives
- Playwright tests run the real server on the demo household, by mouse, by keyboard only and at phone width, and compare every figure on the screen with the API's
- First run without data offers two ways in: look around with demo data, or connect a bank. Without Plaid keys it says exactly which settings to add and where to get them. With production keys it first asks for the encryption key's check code and says how to print it
- Demo data is clearly labelled on every screen, lives in its own database, and one action leaves it for real data. It never mixes with real data
- Demo mode stores the mock's seed and start date, so a restart on a later day carries on from the same data
- Connections lists each bank with its accounts, last sync, state in plain words, and one next step: sync, repair, or renew consent, from 30 days before it expires. "Importing history" shows until it's complete
- "Banks used: 3 of 10, for life" is always visible, and is explained before the first link. Linking lists existing banks first and offers repair; a likely duplicate asks before going on
- Disconnect keeps history and says so. Permanent removal needs the bank's name typed in and says the slot isn't returned
- Plaid Link loads only when it's opened; the security headers allow Plaid's own script and frame on this screen only

---
id: 30
title: 'Upgrade rehearsal, backup screen and retention'
state: merged
depends: [4, 6, 7]
builder: claude-sonnet-5-6
verifier: gemini-4-neon
commit: e35d40c63d65d63a9cfd6c1989d45975c9258f18
---

## Acceptance

- A database from every earlier migration, with data, upgrades to the current one with the same totals. Part of the release gate from now on
- Backups run daily, after linking a bank and before migrations, and keep 7 daily, 4 weekly and 3 from before migrations. Tested with a moving clock, including days when the server was off
- Settings shows the last backup, its size, the list, and a "back up now" button. It says that the key isn't in the backup, how to print it, and how to restore. A failed or old backup is shown on Overview
- Backup, wipe and restore bring back data and bank connections, given the key. Tested in the container
- A full disk, a read-only folder and a damaged backup give a clear message and never harm the database

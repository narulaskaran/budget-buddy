---
id: 4
title: 'Schema, migrations, search, audit log, encryption key, backup and restore'
state: merged
depends: [1, 3]
builder: gpt-6.3-astra
verifier: grok-4.7
commit: f7c7c2b1c635875fce24cdced560e470e79e68c1
---

## Acceptance

- All SPEC section 5 tables exist, with foreign keys and indexes
- Backup, wipe and restore work with the saved key; a wrong key gives a clear error
- A failed migration leaves the original database untouched
- Area: `packages/db`, plus the container commands and release-gate steps this item needs
- Conventions from SPEC section 5 hold in the schema: integer cents, UUIDv7 IDs, `sync_seq` and `deleted_at` on synced rows, calendar dates as text
- The database refuses bad data where it can: provider IDs unique per connection, one transfer pair per transaction, foreign keys on, valid enum values
- WAL, `BEGIN IMMEDIATE` for writes, and `synchronous = FULL` available for the token commit
- Access tokens are AES-256-GCM encrypted with a fresh nonce and bound to their row; MCP tokens are stored only as hashes; neither is reachable from the general query exports
- Key: created at `/data/secret.key` with mode 0600 or taken from `SECRET_KEY`. If encrypted data exists and the key is missing, start-up stops with a clear error and never creates a new key
- A container command prints the key; another restores a backup. A short check code proves the key was saved
- Backups use `VACUUM INTO`, run before every migration, appear atomically, and keep 7 daily and 4 weekly. The key is never inside one
- Search (FTS5) stays in step with inserts, edits and deletes, and copes with quotes and punctuation in a query
- Audit log stores before and after values, actor and batch, enough to undo one field without touching a later edit
- `check:release` covers migrate, backup, wipe, restore with the key, wrong key, and a failed migration, in the real container

---
id: 4
title: 'Schema, migrations, search, audit log, encryption key, backup and restore'
state: ready
depends: [1, 3]
builder:
verifier:
commit:
---

## Acceptance

- All SPEC section 5 tables exist, with foreign keys and indexes
- Backup, wipe and restore work with the saved key; a wrong key gives a clear error
- A failed migration leaves the original database untouched

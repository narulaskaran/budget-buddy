---
id: 27
title: 'CSV and JSON exports'
state: merged
depends: [22]
builder: claude-opus-5-6
verifier: gemini-4-neon
commit: 22b09128f0726d9b372cbc83449e3a1c77b8a406
---

## Acceptance

- Settings offers transactions as CSV, for all or for the current filters, and everything as JSON
- CSV: one row per ledger line, stable documented columns, dates as ISO, amounts as plain decimals with the documented sign, correct quoting in UTF-8, and text that starts with `=`, `+`, `-` or `@` made safe for spreadsheets. The sum equals the screen's total for the same filters
- JSON: every table a person would want, with a version number and documentation, and no token, key, hash or raw bank payload. A test plants secrets in every secret column and looks for them in the output
- Streams 100,000 rows without loading them all into memory or blocking other requests
- File names carry the date and range

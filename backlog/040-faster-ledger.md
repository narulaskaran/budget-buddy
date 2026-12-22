---
id: 40
title: 'Faster ledger: shared indexes, one-pass totals, batched queries'
state: merged
depends: [16, 18, 22, 53]
builder: claude-opus-5-6
verifier: gemini-4-neon
commit: aad4c6d5df40ea6dc22b6a0c361d345ae347c027
---

## Acceptance

- One migration covering all index, view and trigger changes needed across Transactions, Review, Budgets, Recurring, Typing and Analytics, rather than adding migrations one feature at a time
- Add trigger-maintained `has_splits` on `transactions` and rewrite `v_ledger_lines` with a `split_agg` CTE so split and difference branches drive from `transaction_splits` instead of rescanning all transactions
- Add shared indexes in the same migration: `split_parent_cat(transaction_id, category_id) WHERE deleted_at IS NULL`, `review_open(date DESC, id ASC) WHERE deleted_at IS NULL AND voided=0 AND needs_review=1 AND reviewed=0`, `merchant_cat_live(merchant, category_id) WHERE deleted_at IS NULL AND category_id IS NOT NULL`, `merchant_key_date(lower(trim(merchant)), date) WHERE deleted_at IS NULL AND voided=0`, `recurring_by_bill(recurring_id, due_date) WHERE deleted_at IS NULL`, `manual_pairs(out_id, in_id) WHERE deleted_at IS NULL AND derived=0`, and `transaction_tags_by_tx(transaction_id)`
- Guard `typing_transaction_update` so `reviewed` changes only enqueue `typing_queue` when `old.pending_ask=1`, preventing keyboard triage from running `retype()` on ordinary rows
- Run `ANALYZE` at the end of the migration and `PRAGMA optimize` on clean database close so SQLite chooses `parent`/`split_parent_cat` over `split_category`
- Measured on 100,000 transactions: unfiltered `SELECT -sum(amount_cents) FROM v_ledger_lines WHERE counts_as_spending=1` drops from 228 ms today to under 90 ms; category + month `listTransactions` drops from 499–645 ms today to under 15 ms; `lower(trim(merchant))` lookup drops from 46 ms full scan to under 5 ms for typical bill merchants; marking `reviewed=1` on a non-`pending_ask` row stays under 5 ms
- Every existing fixture, random ledger and upgrade-rehearsal test produces identical cents and rows to before
- Collapse filtered `transactionTotals` in `packages/db/src/transactions.ts` from three separate `v_ledger_lines` passes (count, foreign count, sums) into one pass, and rewrite `getTransaction`'s `transfer_pairs` `out_id=? OR in_id=?` lookup as `UNION ALL` so it uses `paired_out` and `paired_in`
- Eliminate duplicate `v_ledger_lines` scans in `packages/db/src/summary.ts` and `packages/db/src/budgets.ts`: derive current-month category totals and 3-month no-budget averages from the single `monthlyLines` scan, batch occurrence transaction-presence checks instead of N+1 `transactionPresent` calls, replace `SELECT min(cash_date) FROM v_ledger_lines` in `budgets.ts` with the indexed `transactions.date` lookup, and compute `budgetSuggestions` in one 3-month query instead of three full `summarizeMonth` calls
- Replace N+1 `likely()` and `reasons()` queries in `packages/db/src/review.ts` (`listReview`) with two batched queries over deduplicated merchants and page transaction IDs
- Batch per-bill N+1 lookups (`endedOf`, `priceChangeFor`, `nextDateOf`) in `packages/db/src/recurring.ts` (`listRecurrings`)
- Measured on 100,000 transactions: category + month `transactionTotals` drops from 1,818–2,005 ms today to under 20 ms; search `"maple"` `transactionTotals` drops from 529–660 ms today to under 50 ms; `listReview(50)` drops from 556–1,425 ms today to under 15 ms (5,000 rows: 12.1 ms to under 3 ms); cold `summarizeMonth` with 2-year rollover drops from 546 ms today to under 120 ms (5,000 rows: 28 ms to under 10 ms); cold `budgetSuggestions` drops from 2,103 ms today to under 120 ms (5,000 rows: 101 ms to under 15 ms)
- All totals, review suggestions, budget suggestions and recurring lists match existing outputs identically

## Settled while building

Items 16 to 53 had already met several targets. Measured again, these parts gained nothing or did harm, so they are left out:

- `ANALYZE`: on a new database it made SQLite plan search writes badly and doubled import time. Plans without statistics meet the targets
- The indexes for review, likely categories, manual pairs, tags and `lower(trim(merchant))`, which no query uses
- `split_agg`: a small index of split rows by date does the same and also serves month queries
- "All spending ever" takes about 100 ms, not 90

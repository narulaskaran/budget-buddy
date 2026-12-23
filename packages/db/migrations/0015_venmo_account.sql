-- Each Venmo payment becomes a transaction of its own in a Venmo account, and the
-- bank's line only a transfer. The app adds the transactions when it starts, in
-- one step. This keeps what was known of them, which was on the bank's lines.
ALTER TABLE `venmo_payments` ADD `transaction_id` text REFERENCES transactions(id);
CREATE UNIQUE INDEX `venmo_payments_transaction_id_unique` ON `venmo_payments` (`transaction_id`);
ALTER TABLE `venmo_payments` ADD `found_category_id` text;
UPDATE venmo_payments AS p SET found_category_id=coalesce(
 (SELECT s.category_id FROM transaction_splits s WHERE s.payment_id=p.id
  AND s.deleted_at IS NULL AND s.category_id IS NOT NULL LIMIT 1),
 (SELECT m.category_id FROM venmo_matches m WHERE m.payment_id=p.id),
 -- One payment sent on whole was named on the line of the transfer after it.
 (SELECT m.category_id FROM venmo_matches m WHERE p.source='balance'
  AND m.payment_id=(SELECT c.id FROM venmo_payments c
   WHERE c.kind='cash-out' AND c.at>p.at ORDER BY c.at, c.id LIMIT 1)))
 WHERE kind<>'cash-out';
UPDATE transaction_splits SET deleted_at=datetime('now')
 WHERE payment_id IS NOT NULL AND deleted_at IS NULL;
INSERT INTO typing_queue SELECT id,account_id,merchant,date,amount_cents FROM transactions
 WHERE id IN (SELECT transaction_id FROM venmo_matches WHERE payment_id IS NOT NULL);

-- Set only while sync writes the description the bank changed.
ALTER TABLE sync_clock ADD COLUMN bank integer NOT NULL DEFAULT 0;
ALTER TABLE transactions ADD COLUMN has_splits integer NOT NULL DEFAULT 0 CONSTRAINT valid_has_splits CHECK(has_splits IN (0,1));
CREATE INDEX split_rows ON transactions(date) WHERE has_splits=1;
CREATE INDEX inherited ON transactions(inherited_category_id) WHERE inherits_category=1;
CREATE INDEX asked ON transactions(reviewed) WHERE pending_ask=1;
CREATE INDEX posted_amounts ON transactions(account_id,date,amount_cents) WHERE pending=0 AND deleted_at IS NULL AND voided=0;
CREATE INDEX by_bill ON recurring_occurrences(recurring_id,due_date) WHERE deleted_at IS NULL;

-- Which rows are split. Filling it in is not a change to any row.
UPDATE sync_clock SET writing=1;
UPDATE transactions SET has_splits=1 WHERE id IN (SELECT transaction_id FROM transaction_splits WHERE deleted_at IS NULL);
UPDATE sync_clock SET writing=0;
CREATE TRIGGER split_added AFTER INSERT ON transaction_splits WHEN new.deleted_at IS NULL BEGIN
 UPDATE transactions SET has_splits=1 WHERE id=new.transaction_id AND has_splits=0;
END;
CREATE TRIGGER split_changed AFTER UPDATE OF transaction_id,deleted_at ON transaction_splits
WHEN old.transaction_id IS NOT new.transaction_id OR old.deleted_at IS NOT new.deleted_at BEGIN
 UPDATE transactions SET has_splits=1-has_splits WHERE id IN (old.transaction_id,new.transaction_id)
  AND has_splits<>EXISTS(SELECT 1 FROM transaction_splits x WHERE x.transaction_id=transactions.id AND x.deleted_at IS NULL);
END;
CREATE TRIGGER split_removed AFTER DELETE ON transaction_splits BEGIN
 UPDATE transactions SET has_splits=0 WHERE id=old.transaction_id AND has_splits=1
  AND NOT EXISTS(SELECT 1 FROM transaction_splits x WHERE x.transaction_id=old.transaction_id AND x.deleted_at IS NULL);
END;

-- Reviewing a row settles a question a pending match or an agent left open.
-- With no such question, typing has nothing to do.
DROP TRIGGER typing_transaction_update;
CREATE TRIGGER typing_transaction_update AFTER UPDATE OF id,account_id,date,amount_cents,merchant,pending,category_id,category_source,plaid_primary,plaid_detailed,user_type,rule_type,excluded,voided,reviewed,deleted_at,pending_transaction_id ON transactions
WHEN old.id IS NOT new.id OR old.account_id IS NOT new.account_id OR old.date IS NOT new.date OR old.amount_cents IS NOT new.amount_cents OR old.merchant IS NOT new.merchant OR old.pending IS NOT new.pending OR old.category_id IS NOT new.category_id OR old.category_source IS NOT new.category_source OR old.plaid_primary IS NOT new.plaid_primary OR old.plaid_detailed IS NOT new.plaid_detailed OR old.user_type IS NOT new.user_type OR old.rule_type IS NOT new.rule_type OR old.excluded IS NOT new.excluded OR old.voided IS NOT new.voided OR (old.reviewed IS NOT new.reviewed
 AND (old.pending_ask=1 OR EXISTS(SELECT 1 FROM ai_suggestions WHERE transaction_id=old.id AND deleted_at IS NULL AND decision='suggested'))) OR old.deleted_at IS NOT new.deleted_at OR old.pending_transaction_id IS NOT new.pending_transaction_id BEGIN
 INSERT INTO typing_queue VALUES(old.id,old.account_id,old.merchant,old.date,old.amount_cents);
 INSERT INTO typing_queue VALUES(new.id,new.account_id,new.merchant,new.date,new.amount_cents);
 INSERT INTO typing_queue SELECT id,account_id,merchant,date,amount_cents FROM transactions WHERE id IN (old.pending_transaction_id,new.pending_transaction_id);
END;

-- Only the bank may change a description, and sync says when it does.
DROP TRIGGER original_description;
CREATE TRIGGER original_description BEFORE UPDATE OF description ON transactions
WHEN old.description IS NOT new.description AND (SELECT bank FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'Original description is immutable');
END;

-- The same lines as before. Rows with splits come from their own small index
-- instead of asking every row for its splits, once per branch.
DROP VIEW v_ledger_lines;
CREATE VIEW v_ledger_lines AS
SELECT t.id AS transaction_id,
 NULL AS split_id,
 t.account_id AS account_id,
 c.id AS category_id,
 c.group_id AS group_id,
 t.type AS type,
 t.merchant AS merchant,
 (t.amount_cents-(t.amount_cents/t.spread_months)*(t.spread_months-1)) AS amount_cents,
 t.date AS budget_date,
 t.date AS cash_date,
 t.pending AS pending,
 (t.excluded OR 0 OR t.inherited_excluded OR coalesce(c.excluded,0) OR coalesce(g.excluded,0)) AS excluded,
 EXISTS(SELECT 1 FROM recurring_occurrences o LEFT JOIN recurrings r ON r.id=o.recurring_id WHERE o.matched_transaction_id=t.id AND o.deleted_at IS NULL AND o.status<>'skipped' AND coalesce(r.amount_cents,0)<=0) AS recurring,
 (t.needs_review OR 0) AS needs_review,
 (t.type_reason IS 'unpaired-transfer') AS unanswered,
 (a.currency<>'USD') AS is_foreign,
 (t.type IS 'regular' AND NOT (t.excluded OR 0 OR t.inherited_excluded OR coalesce(c.excluded,0) OR coalesce(g.excluded,0)) AND a.currency='USD') AS counts_as_spending,
 t.amount_cents AS bank_amount_cents,
 t.excluded AS transaction_excluded
FROM transactions t
CROSS JOIN accounts a ON a.id=t.account_id
LEFT JOIN categories c ON c.id=CASE WHEN t.inherits_category=1 THEN t.inherited_category_id ELSE t.category_id END
LEFT JOIN category_groups g ON g.id=c.group_id
WHERE t.deleted_at IS NULL AND t.voided=0
 AND NOT (t.pending=1 AND EXISTS(SELECT 1 FROM transactions p WHERE p.pending_transaction_id=t.id AND p.deleted_at IS NULL AND p.voided=0 AND p.pending=0))
 AND (t.has_splits=0
 -- A lone adjustment split that the parent no longer needs leaves it unsplit.
 OR (t.amount_cents=0 AND (SELECT count(*) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL)=1
 AND EXISTS(SELECT 1 FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL AND x.flagged=1 AND x.category_id IS NULL AND x.amount_cents<>0)))
UNION ALL
SELECT t.id AS transaction_id,
 NULL AS split_id,
 t.account_id AS account_id,
 c.id AS category_id,
 c.group_id AS group_id,
 t.type AS type,
 t.merchant AS merchant,
 (t.amount_cents/t.spread_months) AS amount_cents,
 printf('%04d-%02d-01',(substr(t.date,1,4)*12+substr(t.date,6,2)-1+n.column1)/12,(substr(t.date,1,4)*12+substr(t.date,6,2)-1+n.column1)%12+1) AS budget_date,
 t.date AS cash_date,
 t.pending AS pending,
 (t.excluded OR 0 OR t.inherited_excluded OR coalesce(c.excluded,0) OR coalesce(g.excluded,0)) AS excluded,
 EXISTS(SELECT 1 FROM recurring_occurrences o LEFT JOIN recurrings r ON r.id=o.recurring_id WHERE o.matched_transaction_id=t.id AND o.deleted_at IS NULL AND o.status<>'skipped' AND coalesce(r.amount_cents,0)<=0) AS recurring,
 (t.needs_review OR 0) AS needs_review,
 (t.type_reason IS 'unpaired-transfer') AS unanswered,
 (a.currency<>'USD') AS is_foreign,
 (t.type IS 'regular' AND NOT (t.excluded OR 0 OR t.inherited_excluded OR coalesce(c.excluded,0) OR coalesce(g.excluded,0)) AND a.currency='USD') AS counts_as_spending,
 t.amount_cents AS bank_amount_cents,
 t.excluded AS transaction_excluded
FROM transactions t
CROSS JOIN (VALUES(1),(2),(3),(4),(5),(6),(7),(8),(9),(10),(11)) n ON n.column1<t.spread_months
CROSS JOIN accounts a ON a.id=t.account_id
LEFT JOIN categories c ON c.id=CASE WHEN t.inherits_category=1 THEN t.inherited_category_id ELSE t.category_id END
LEFT JOIN category_groups g ON g.id=c.group_id
WHERE t.spread_months>1 AND t.deleted_at IS NULL AND t.voided=0
 AND NOT (t.pending=1 AND EXISTS(SELECT 1 FROM transactions p WHERE p.pending_transaction_id=t.id AND p.deleted_at IS NULL AND p.voided=0 AND p.pending=0))
 AND (t.has_splits=0
 -- A lone adjustment split that the parent no longer needs leaves it unsplit.
 OR (t.amount_cents=0 AND (SELECT count(*) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL)=1
 AND EXISTS(SELECT 1 FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL AND x.flagged=1 AND x.category_id IS NULL AND x.amount_cents<>0)))
UNION ALL
SELECT t.id AS transaction_id,
 s.id AS split_id,
 t.account_id AS account_id,
 c.id AS category_id,
 c.group_id AS group_id,
 t.type AS type,
 t.merchant AS merchant,
 ((s.amount_cents+CASE WHEN s.id IS (SELECT min(x.id) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL AND x.flagged=1 AND x.category_id IS NULL) THEN (t.amount_cents-(SELECT sum(x.amount_cents) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL)) ELSE 0 END)-((s.amount_cents+CASE WHEN s.id IS (SELECT min(x.id) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL AND x.flagged=1 AND x.category_id IS NULL) THEN (t.amount_cents-(SELECT sum(x.amount_cents) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL)) ELSE 0 END)/t.spread_months)*(t.spread_months-1)) AS amount_cents,
 t.date AS budget_date,
 t.date AS cash_date,
 t.pending AS pending,
 (t.excluded OR s.excluded OR t.inherited_excluded OR coalesce(c.excluded,0) OR coalesce(g.excluded,0)) AS excluded,
 EXISTS(SELECT 1 FROM recurring_occurrences o LEFT JOIN recurrings r ON r.id=o.recurring_id WHERE o.matched_transaction_id=t.id AND o.deleted_at IS NULL AND o.status<>'skipped' AND coalesce(r.amount_cents,0)<=0) AS recurring,
 (t.needs_review OR s.flagged) AS needs_review,
 (t.type_reason IS 'unpaired-transfer') AS unanswered,
 (a.currency<>'USD') AS is_foreign,
 (t.type IS 'regular' AND NOT (t.excluded OR s.excluded OR t.inherited_excluded OR coalesce(c.excluded,0) OR coalesce(g.excluded,0)) AND a.currency='USD') AS counts_as_spending,
 t.amount_cents AS bank_amount_cents,
 t.excluded AS transaction_excluded
FROM transactions t CROSS JOIN transaction_splits s ON s.transaction_id=t.id AND s.deleted_at IS NULL
CROSS JOIN accounts a ON a.id=t.account_id
LEFT JOIN categories c ON c.id=s.category_id
LEFT JOIN category_groups g ON g.id=c.group_id
WHERE t.has_splits=1 AND t.deleted_at IS NULL AND t.voided=0
 AND NOT (t.pending=1 AND EXISTS(SELECT 1 FROM transactions p WHERE p.pending_transaction_id=t.id AND p.deleted_at IS NULL AND p.voided=0 AND p.pending=0))
 AND NOT ((t.amount_cents-(SELECT sum(x.amount_cents) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL))<>0 AND s.id IS (SELECT min(x.id) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL AND x.flagged=1 AND x.category_id IS NULL) AND s.amount_cents+(t.amount_cents-(SELECT sum(x.amount_cents) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL))=0)
UNION ALL
SELECT t.id AS transaction_id,
 s.id AS split_id,
 t.account_id AS account_id,
 c.id AS category_id,
 c.group_id AS group_id,
 t.type AS type,
 t.merchant AS merchant,
 ((s.amount_cents+CASE WHEN s.id IS (SELECT min(x.id) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL AND x.flagged=1 AND x.category_id IS NULL) THEN (t.amount_cents-(SELECT sum(x.amount_cents) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL)) ELSE 0 END)/t.spread_months) AS amount_cents,
 printf('%04d-%02d-01',(substr(t.date,1,4)*12+substr(t.date,6,2)-1+n.column1)/12,(substr(t.date,1,4)*12+substr(t.date,6,2)-1+n.column1)%12+1) AS budget_date,
 t.date AS cash_date,
 t.pending AS pending,
 (t.excluded OR s.excluded OR t.inherited_excluded OR coalesce(c.excluded,0) OR coalesce(g.excluded,0)) AS excluded,
 EXISTS(SELECT 1 FROM recurring_occurrences o LEFT JOIN recurrings r ON r.id=o.recurring_id WHERE o.matched_transaction_id=t.id AND o.deleted_at IS NULL AND o.status<>'skipped' AND coalesce(r.amount_cents,0)<=0) AS recurring,
 (t.needs_review OR s.flagged) AS needs_review,
 (t.type_reason IS 'unpaired-transfer') AS unanswered,
 (a.currency<>'USD') AS is_foreign,
 (t.type IS 'regular' AND NOT (t.excluded OR s.excluded OR t.inherited_excluded OR coalesce(c.excluded,0) OR coalesce(g.excluded,0)) AND a.currency='USD') AS counts_as_spending,
 t.amount_cents AS bank_amount_cents,
 t.excluded AS transaction_excluded
FROM transactions t CROSS JOIN transaction_splits s ON s.transaction_id=t.id AND s.deleted_at IS NULL
CROSS JOIN (VALUES(1),(2),(3),(4),(5),(6),(7),(8),(9),(10),(11)) n ON n.column1<t.spread_months
CROSS JOIN accounts a ON a.id=t.account_id
LEFT JOIN categories c ON c.id=s.category_id
LEFT JOIN category_groups g ON g.id=c.group_id
WHERE t.has_splits=1 AND t.spread_months>1 AND t.deleted_at IS NULL AND t.voided=0
 AND NOT (t.pending=1 AND EXISTS(SELECT 1 FROM transactions p WHERE p.pending_transaction_id=t.id AND p.deleted_at IS NULL AND p.voided=0 AND p.pending=0))
 AND NOT ((t.amount_cents-(SELECT sum(x.amount_cents) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL))<>0 AND s.id IS (SELECT min(x.id) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL AND x.flagged=1 AND x.category_id IS NULL) AND s.amount_cents+(t.amount_cents-(SELECT sum(x.amount_cents) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL))=0)
UNION ALL
SELECT t.id AS transaction_id,
 'unsaved:'||t.id||':difference' AS split_id,
 t.account_id AS account_id,
 c.id AS category_id,
 c.group_id AS group_id,
 t.type AS type,
 t.merchant AS merchant,
 ((t.amount_cents-(SELECT sum(x.amount_cents) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL))-((t.amount_cents-(SELECT sum(x.amount_cents) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL))/t.spread_months)*(t.spread_months-1)) AS amount_cents,
 t.date AS budget_date,
 t.date AS cash_date,
 t.pending AS pending,
 (t.excluded OR 0 OR t.inherited_excluded OR coalesce(c.excluded,0) OR coalesce(g.excluded,0)) AS excluded,
 EXISTS(SELECT 1 FROM recurring_occurrences o LEFT JOIN recurrings r ON r.id=o.recurring_id WHERE o.matched_transaction_id=t.id AND o.deleted_at IS NULL AND o.status<>'skipped' AND coalesce(r.amount_cents,0)<=0) AS recurring,
 (t.needs_review OR 1) AS needs_review,
 (t.type_reason IS 'unpaired-transfer') AS unanswered,
 (a.currency<>'USD') AS is_foreign,
 (t.type IS 'regular' AND NOT (t.excluded OR 0 OR t.inherited_excluded OR coalesce(c.excluded,0) OR coalesce(g.excluded,0)) AND a.currency='USD') AS counts_as_spending,
 t.amount_cents AS bank_amount_cents,
 t.excluded AS transaction_excluded
FROM transactions t
CROSS JOIN accounts a ON a.id=t.account_id
LEFT JOIN categories c ON c.id=NULL
LEFT JOIN category_groups g ON g.id=c.group_id
WHERE t.has_splits=1 AND t.deleted_at IS NULL AND t.voided=0
 AND NOT (t.pending=1 AND EXISTS(SELECT 1 FROM transactions p WHERE p.pending_transaction_id=t.id AND p.deleted_at IS NULL AND p.voided=0 AND p.pending=0))
 AND (t.amount_cents-(SELECT sum(x.amount_cents) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL))<>0 AND (SELECT min(x.id) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL AND x.flagged=1 AND x.category_id IS NULL) IS NULL
UNION ALL
SELECT t.id AS transaction_id,
 'unsaved:'||t.id||':difference' AS split_id,
 t.account_id AS account_id,
 c.id AS category_id,
 c.group_id AS group_id,
 t.type AS type,
 t.merchant AS merchant,
 ((t.amount_cents-(SELECT sum(x.amount_cents) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL))/t.spread_months) AS amount_cents,
 printf('%04d-%02d-01',(substr(t.date,1,4)*12+substr(t.date,6,2)-1+n.column1)/12,(substr(t.date,1,4)*12+substr(t.date,6,2)-1+n.column1)%12+1) AS budget_date,
 t.date AS cash_date,
 t.pending AS pending,
 (t.excluded OR 0 OR t.inherited_excluded OR coalesce(c.excluded,0) OR coalesce(g.excluded,0)) AS excluded,
 EXISTS(SELECT 1 FROM recurring_occurrences o LEFT JOIN recurrings r ON r.id=o.recurring_id WHERE o.matched_transaction_id=t.id AND o.deleted_at IS NULL AND o.status<>'skipped' AND coalesce(r.amount_cents,0)<=0) AS recurring,
 (t.needs_review OR 1) AS needs_review,
 (t.type_reason IS 'unpaired-transfer') AS unanswered,
 (a.currency<>'USD') AS is_foreign,
 (t.type IS 'regular' AND NOT (t.excluded OR 0 OR t.inherited_excluded OR coalesce(c.excluded,0) OR coalesce(g.excluded,0)) AND a.currency='USD') AS counts_as_spending,
 t.amount_cents AS bank_amount_cents,
 t.excluded AS transaction_excluded
FROM transactions t
CROSS JOIN (VALUES(1),(2),(3),(4),(5),(6),(7),(8),(9),(10),(11)) n ON n.column1<t.spread_months
CROSS JOIN accounts a ON a.id=t.account_id
LEFT JOIN categories c ON c.id=NULL
LEFT JOIN category_groups g ON g.id=c.group_id
WHERE t.has_splits=1 AND t.spread_months>1 AND t.deleted_at IS NULL AND t.voided=0
 AND NOT (t.pending=1 AND EXISTS(SELECT 1 FROM transactions p WHERE p.pending_transaction_id=t.id AND p.deleted_at IS NULL AND p.voided=0 AND p.pending=0))
 AND (t.amount_cents-(SELECT sum(x.amount_cents) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL))<>0 AND (SELECT min(x.id) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL AND x.flagged=1 AND x.category_id IS NULL) IS NULL;

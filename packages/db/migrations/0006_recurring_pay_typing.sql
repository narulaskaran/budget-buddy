-- Matched recurring pay stays income, not a recurring bill.
CREATE TRIGGER typing_recurring_update AFTER UPDATE OF amount_cents ON recurrings
WHEN (coalesce(old.amount_cents,0)>0) IS NOT (coalesce(new.amount_cents,0)>0) BEGIN
 INSERT INTO typing_queue SELECT t.id,t.account_id,t.merchant,t.date,t.amount_cents FROM transactions t JOIN recurring_occurrences o ON o.matched_transaction_id=t.id WHERE o.recurring_id=new.id AND o.deleted_at IS NULL;
END;

INSERT INTO typing_queue
SELECT DISTINCT t.id,t.account_id,t.merchant,t.date,t.amount_cents
FROM transactions t
JOIN recurring_occurrences o ON o.matched_transaction_id=t.id
JOIN recurrings r ON r.id=o.recurring_id
WHERE o.deleted_at IS NULL AND o.status<>'skipped' AND coalesce(r.amount_cents,0)>0;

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
 AND (NOT EXISTS(SELECT 1 FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL)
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
 AND (NOT EXISTS(SELECT 1 FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL)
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
WHERE t.deleted_at IS NULL AND t.voided=0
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
WHERE t.spread_months>1 AND t.deleted_at IS NULL AND t.voided=0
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
WHERE t.deleted_at IS NULL AND t.voided=0
 AND NOT (t.pending=1 AND EXISTS(SELECT 1 FROM transactions p WHERE p.pending_transaction_id=t.id AND p.deleted_at IS NULL AND p.voided=0 AND p.pending=0))
 AND EXISTS(SELECT 1 FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL) AND (t.amount_cents-(SELECT sum(x.amount_cents) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL))<>0 AND (SELECT min(x.id) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL AND x.flagged=1 AND x.category_id IS NULL) IS NULL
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
WHERE t.spread_months>1 AND t.deleted_at IS NULL AND t.voided=0
 AND NOT (t.pending=1 AND EXISTS(SELECT 1 FROM transactions p WHERE p.pending_transaction_id=t.id AND p.deleted_at IS NULL AND p.voided=0 AND p.pending=0))
 AND EXISTS(SELECT 1 FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL) AND (t.amount_cents-(SELECT sum(x.amount_cents) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL))<>0 AND (SELECT min(x.id) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL AND x.flagged=1 AND x.category_id IS NULL) IS NULL;

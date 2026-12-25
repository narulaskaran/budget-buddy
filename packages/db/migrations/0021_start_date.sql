-- Added in place, so that the table keeps its row and its triggers.
ALTER TABLE `settings` ADD COLUMN `start_date` text CONSTRAINT "valid_start_date" CHECK("start_date" is null or (length("start_date")=10 and date("start_date",'+0 days') is "start_date" and "start_date">='0001-01-01'));
--> statement-breakpoint
-- The same lines as before, but none of a transaction dated before the start date.
DROP VIEW v_ledger_lines;
--> statement-breakpoint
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
 (EXISTS(SELECT 1 FROM recurring_occurrences o LEFT JOIN recurrings r ON r.id=o.recurring_id WHERE o.matched_transaction_id=t.id AND o.deleted_at IS NULL AND o.status<>'skipped' AND coalesce(r.amount_cents,0)<=0) OR EXISTS(SELECT 1 FROM scheduled_charges sc WHERE sc.matched_transaction_id=t.id AND sc.deleted_at IS NULL AND sc.status='matched')) AS recurring,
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
 AND t.date>=coalesce((SELECT start_date FROM settings WHERE deleted_at IS NULL),'')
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
 (EXISTS(SELECT 1 FROM recurring_occurrences o LEFT JOIN recurrings r ON r.id=o.recurring_id WHERE o.matched_transaction_id=t.id AND o.deleted_at IS NULL AND o.status<>'skipped' AND coalesce(r.amount_cents,0)<=0) OR EXISTS(SELECT 1 FROM scheduled_charges sc WHERE sc.matched_transaction_id=t.id AND sc.deleted_at IS NULL AND sc.status='matched')) AS recurring,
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
 AND t.date>=coalesce((SELECT start_date FROM settings WHERE deleted_at IS NULL),'')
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
 coalesce(s.date,t.date) AS budget_date,
 t.date AS cash_date,
 t.pending AS pending,
 (t.excluded OR s.excluded OR t.inherited_excluded OR coalesce(c.excluded,0) OR coalesce(g.excluded,0)) AS excluded,
 (EXISTS(SELECT 1 FROM recurring_occurrences o LEFT JOIN recurrings r ON r.id=o.recurring_id WHERE o.matched_transaction_id=t.id AND o.deleted_at IS NULL AND o.status<>'skipped' AND coalesce(r.amount_cents,0)<=0 AND (o.amount_cents<=0 OR o.category_id IS s.category_id)) OR EXISTS(SELECT 1 FROM scheduled_charges sc WHERE sc.matched_transaction_id=t.id AND sc.deleted_at IS NULL AND sc.status='matched')) AS recurring,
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
 AND t.date>=coalesce((SELECT start_date FROM settings WHERE deleted_at IS NULL),'')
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
 printf('%04d-%02d-01',(substr(coalesce(s.date,t.date),1,4)*12+substr(coalesce(s.date,t.date),6,2)-1+n.column1)/12,(substr(coalesce(s.date,t.date),1,4)*12+substr(coalesce(s.date,t.date),6,2)-1+n.column1)%12+1) AS budget_date,
 t.date AS cash_date,
 t.pending AS pending,
 (t.excluded OR s.excluded OR t.inherited_excluded OR coalesce(c.excluded,0) OR coalesce(g.excluded,0)) AS excluded,
 (EXISTS(SELECT 1 FROM recurring_occurrences o LEFT JOIN recurrings r ON r.id=o.recurring_id WHERE o.matched_transaction_id=t.id AND o.deleted_at IS NULL AND o.status<>'skipped' AND coalesce(r.amount_cents,0)<=0 AND (o.amount_cents<=0 OR o.category_id IS s.category_id)) OR EXISTS(SELECT 1 FROM scheduled_charges sc WHERE sc.matched_transaction_id=t.id AND sc.deleted_at IS NULL AND sc.status='matched')) AS recurring,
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
 AND t.date>=coalesce((SELECT start_date FROM settings WHERE deleted_at IS NULL),'')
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
 (EXISTS(SELECT 1 FROM recurring_occurrences o LEFT JOIN recurrings r ON r.id=o.recurring_id WHERE o.matched_transaction_id=t.id AND o.deleted_at IS NULL AND o.status<>'skipped' AND coalesce(r.amount_cents,0)<=0 AND (o.amount_cents<=0 OR o.category_id IS NULL)) OR EXISTS(SELECT 1 FROM scheduled_charges sc WHERE sc.matched_transaction_id=t.id AND sc.deleted_at IS NULL AND sc.status='matched')) AS recurring,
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
 AND t.date>=coalesce((SELECT start_date FROM settings WHERE deleted_at IS NULL),'')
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
 (EXISTS(SELECT 1 FROM recurring_occurrences o LEFT JOIN recurrings r ON r.id=o.recurring_id WHERE o.matched_transaction_id=t.id AND o.deleted_at IS NULL AND o.status<>'skipped' AND coalesce(r.amount_cents,0)<=0 AND (o.amount_cents<=0 OR o.category_id IS NULL)) OR EXISTS(SELECT 1 FROM scheduled_charges sc WHERE sc.matched_transaction_id=t.id AND sc.deleted_at IS NULL AND sc.status='matched')) AS recurring,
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
 AND t.date>=coalesce((SELECT start_date FROM settings WHERE deleted_at IS NULL),'')
 AND NOT (t.pending=1 AND EXISTS(SELECT 1 FROM transactions p WHERE p.pending_transaction_id=t.id AND p.deleted_at IS NULL AND p.voided=0 AND p.pending=0))
 AND (t.amount_cents-(SELECT sum(x.amount_cents) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL))<>0 AND (SELECT min(x.id) FROM transaction_splits x WHERE x.transaction_id=t.id AND x.deleted_at IS NULL AND x.flagged=1 AND x.category_id IS NULL) IS NULL;

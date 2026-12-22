-- Pair inserts must stay cheap as the table grows. The earlier trigger asked
-- SQLite for "this id is already an out or an in", which scanned every pair.
-- The same rule, looked up through the unique indexes on each side:
DROP TRIGGER pair_insert;
DROP TRIGGER pair_update;
CREATE TRIGGER pair_insert BEFORE INSERT ON transfer_pairs
WHEN new.deleted_at IS NULL AND (
 new.out_id=new.in_id
 OR EXISTS(SELECT 1 FROM transfer_pairs WHERE deleted_at IS NULL AND id IS NOT new.id AND out_id=new.out_id)
 OR EXISTS(SELECT 1 FROM transfer_pairs WHERE deleted_at IS NULL AND id IS NOT new.id AND in_id=new.out_id)
 OR EXISTS(SELECT 1 FROM transfer_pairs WHERE deleted_at IS NULL AND id IS NOT new.id AND out_id=new.in_id)
 OR EXISTS(SELECT 1 FROM transfer_pairs WHERE deleted_at IS NULL AND id IS NOT new.id AND in_id=new.in_id)
) BEGIN
 SELECT RAISE(ABORT,'Transaction already paired');
END;
CREATE TRIGGER pair_update BEFORE UPDATE ON transfer_pairs
WHEN new.deleted_at IS NULL AND (
 new.out_id=new.in_id
 OR EXISTS(SELECT 1 FROM transfer_pairs WHERE deleted_at IS NULL AND id IS NOT new.id AND out_id=new.out_id)
 OR EXISTS(SELECT 1 FROM transfer_pairs WHERE deleted_at IS NULL AND id IS NOT new.id AND in_id=new.out_id)
 OR EXISTS(SELECT 1 FROM transfer_pairs WHERE deleted_at IS NULL AND id IS NOT new.id AND out_id=new.in_id)
 OR EXISTS(SELECT 1 FROM transfer_pairs WHERE deleted_at IS NULL AND id IS NOT new.id AND in_id=new.in_id)
) BEGIN
 SELECT RAISE(ABORT,'Transaction already paired');
END;

-- Results of transaction typing. Only typing.ts writes these.
ALTER TABLE transactions ADD COLUMN type_reason text CONSTRAINT valid_type_reason CHECK(type_reason IS NULL OR type_reason IN ('user','rule','recurring','card-payment','loan-inflow','transfer-pair','refund','income','unpaired-transfer','default'));
ALTER TABLE transactions ADD COLUMN inherits_category integer NOT NULL DEFAULT 0 CONSTRAINT valid_inherits_category CHECK(inherits_category IN (0,1));
ALTER TABLE transactions ADD COLUMN inherited_category_id text;
ALTER TABLE transactions ADD COLUMN inherited_excluded integer NOT NULL DEFAULT 0 CONSTRAINT valid_inherited_excluded CHECK(inherited_excluded IN (0,1));
ALTER TABLE transactions ADD COLUMN pair_candidate integer NOT NULL DEFAULT 0 CONSTRAINT valid_pair_candidate CHECK(pair_candidate IN (0,1));
-- A pair typing made (1) as opposed to one a person or agent linked (0).
ALTER TABLE transfer_pairs ADD COLUMN derived integer NOT NULL DEFAULT 0 CONSTRAINT valid_derived CHECK(derived IN (0,1));

CREATE INDEX pair_amounts ON transactions(abs(amount_cents), date) WHERE pair_candidate=1;
CREATE INDEX refunded ON transactions(refund_of) WHERE refund_of IS NOT NULL;
CREATE INDEX spread_rows ON transactions(date) WHERE spread_months>1;
CREATE INDEX unanswered_rows ON transactions(id) WHERE type_reason='unpaired-transfer';
CREATE INDEX pending_posted ON transactions(pending_transaction_id)
WHERE pending_transaction_id IS NOT NULL AND deleted_at IS NULL AND voided=0 AND pending=0;

-- What changed since typing last ran, with the values it had. A row of NULLs
-- asks for everything to be typed.
CREATE TABLE typing_queue (
  transaction_id text,
  account_id text,
  merchant text,
  date text,
  amount_cents integer
);
INSERT INTO typing_queue DEFAULT VALUES;

CREATE TRIGGER typing_transaction_insert AFTER INSERT ON transactions BEGIN
 INSERT INTO typing_queue VALUES(new.id,new.account_id,new.merchant,new.date,new.amount_cents);
 INSERT INTO typing_queue SELECT id,account_id,merchant,date,amount_cents FROM transactions WHERE id IN (new.pending_transaction_id);
END;
CREATE TRIGGER typing_transaction_update AFTER UPDATE OF id,account_id,date,amount_cents,merchant,pending,category_id,category_source,plaid_primary,plaid_detailed,user_type,rule_type,excluded,voided,deleted_at,pending_transaction_id ON transactions
WHEN old.id IS NOT new.id OR old.account_id IS NOT new.account_id OR old.date IS NOT new.date OR old.amount_cents IS NOT new.amount_cents OR old.merchant IS NOT new.merchant OR old.pending IS NOT new.pending OR old.category_id IS NOT new.category_id OR old.category_source IS NOT new.category_source OR old.plaid_primary IS NOT new.plaid_primary OR old.plaid_detailed IS NOT new.plaid_detailed OR old.user_type IS NOT new.user_type OR old.rule_type IS NOT new.rule_type OR old.excluded IS NOT new.excluded OR old.voided IS NOT new.voided OR old.deleted_at IS NOT new.deleted_at OR old.pending_transaction_id IS NOT new.pending_transaction_id BEGIN
 INSERT INTO typing_queue VALUES(old.id,old.account_id,old.merchant,old.date,old.amount_cents);
 INSERT INTO typing_queue VALUES(new.id,new.account_id,new.merchant,new.date,new.amount_cents);
 INSERT INTO typing_queue SELECT id,account_id,merchant,date,amount_cents FROM transactions WHERE id IN (old.pending_transaction_id,new.pending_transaction_id);
END;
CREATE TRIGGER typing_transaction_delete AFTER DELETE ON transactions BEGIN
 INSERT INTO typing_queue VALUES(old.id,old.account_id,old.merchant,old.date,old.amount_cents);
 INSERT INTO typing_queue SELECT id,account_id,merchant,date,amount_cents FROM transactions WHERE id IN (old.pending_transaction_id);
END;
CREATE TRIGGER typing_split_insert AFTER INSERT ON transaction_splits BEGIN
 INSERT INTO typing_queue SELECT id,account_id,merchant,date,amount_cents FROM transactions WHERE id IN (new.transaction_id);
END;
CREATE TRIGGER typing_split_update AFTER UPDATE OF transaction_id,category_id,amount_cents,excluded,flagged,deleted_at ON transaction_splits
WHEN old.transaction_id IS NOT new.transaction_id OR old.category_id IS NOT new.category_id OR old.amount_cents IS NOT new.amount_cents OR old.excluded IS NOT new.excluded OR old.flagged IS NOT new.flagged OR old.deleted_at IS NOT new.deleted_at BEGIN
 INSERT INTO typing_queue SELECT id,account_id,merchant,date,amount_cents FROM transactions WHERE id IN (old.transaction_id,new.transaction_id);
END;
CREATE TRIGGER typing_split_delete AFTER DELETE ON transaction_splits BEGIN
 INSERT INTO typing_queue SELECT id,account_id,merchant,date,amount_cents FROM transactions WHERE id IN (old.transaction_id);
END;
CREATE TRIGGER typing_match_insert AFTER INSERT ON recurring_occurrences BEGIN
 INSERT INTO typing_queue SELECT id,account_id,merchant,date,amount_cents FROM transactions WHERE id IN (new.matched_transaction_id);
END;
CREATE TRIGGER typing_match_update AFTER UPDATE OF matched_transaction_id,status,deleted_at ON recurring_occurrences
WHEN old.matched_transaction_id IS NOT new.matched_transaction_id OR old.status IS NOT new.status OR old.deleted_at IS NOT new.deleted_at BEGIN
 INSERT INTO typing_queue SELECT id,account_id,merchant,date,amount_cents FROM transactions WHERE id IN (old.matched_transaction_id,new.matched_transaction_id);
END;
CREATE TRIGGER typing_match_delete AFTER DELETE ON recurring_occurrences BEGIN
 INSERT INTO typing_queue SELECT id,account_id,merchant,date,amount_cents FROM transactions WHERE id IN (old.matched_transaction_id);
END;
CREATE TRIGGER typing_pair_insert AFTER INSERT ON transfer_pairs BEGIN
 INSERT INTO typing_queue SELECT id,account_id,merchant,date,amount_cents FROM transactions WHERE id IN (new.out_id,new.in_id);
END;
CREATE TRIGGER typing_pair_update AFTER UPDATE OF out_id,in_id,deleted_at,derived ON transfer_pairs
WHEN old.out_id IS NOT new.out_id OR old.in_id IS NOT new.in_id OR old.deleted_at IS NOT new.deleted_at OR old.derived IS NOT new.derived BEGIN
 INSERT INTO typing_queue SELECT id,account_id,merchant,date,amount_cents FROM transactions WHERE id IN (old.out_id,old.in_id,new.out_id,new.in_id);
END;
CREATE TRIGGER typing_pair_delete AFTER DELETE ON transfer_pairs BEGIN
 INSERT INTO typing_queue SELECT id,account_id,merchant,date,amount_cents FROM transactions WHERE id IN (old.out_id,old.in_id);
END;
CREATE TRIGGER typing_account_update AFTER UPDATE OF kind,currency ON accounts
WHEN old.kind IS NOT new.kind OR old.currency IS NOT new.currency BEGIN
 INSERT INTO typing_queue SELECT id,account_id,merchant,date,amount_cents FROM transactions WHERE account_id=new.id;
END;
CREATE TRIGGER typing_category_update AFTER UPDATE OF excluded,group_id ON categories
WHEN old.excluded IS NOT new.excluded OR old.group_id IS NOT new.group_id BEGIN
 INSERT INTO typing_queue SELECT id,account_id,merchant,date,amount_cents FROM transactions WHERE amount_cents<0 AND (category_id IN (new.id) OR id IN (SELECT transaction_id FROM transaction_splits WHERE deleted_at IS NULL AND category_id IN (new.id)));
END;
CREATE TRIGGER typing_group_update AFTER UPDATE OF excluded ON category_groups
WHEN old.excluded IS NOT new.excluded BEGIN
 INSERT INTO typing_queue SELECT id,account_id,merchant,date,amount_cents FROM transactions WHERE amount_cents<0 AND (category_id IN (SELECT id FROM categories WHERE group_id=new.id) OR id IN (SELECT transaction_id FROM transaction_splits WHERE deleted_at IS NULL AND category_id IN (SELECT id FROM categories WHERE group_id=new.id)));
END;

-- The one analytical view: the same lines the domain's ledgerLines gives.
-- Split, spread and difference lines are computed here; typing is read from
-- the columns typing.ts saves. Sum counts_as_spending lines for spending.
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
 EXISTS(SELECT 1 FROM recurring_occurrences o WHERE o.matched_transaction_id=t.id AND o.deleted_at IS NULL AND o.status<>'skipped') AS recurring,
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
 EXISTS(SELECT 1 FROM recurring_occurrences o WHERE o.matched_transaction_id=t.id AND o.deleted_at IS NULL AND o.status<>'skipped') AS recurring,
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
 EXISTS(SELECT 1 FROM recurring_occurrences o WHERE o.matched_transaction_id=t.id AND o.deleted_at IS NULL AND o.status<>'skipped') AS recurring,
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
 EXISTS(SELECT 1 FROM recurring_occurrences o WHERE o.matched_transaction_id=t.id AND o.deleted_at IS NULL AND o.status<>'skipped') AS recurring,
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
 EXISTS(SELECT 1 FROM recurring_occurrences o WHERE o.matched_transaction_id=t.id AND o.deleted_at IS NULL AND o.status<>'skipped') AS recurring,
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
 EXISTS(SELECT 1 FROM recurring_occurrences o WHERE o.matched_transaction_id=t.id AND o.deleted_at IS NULL AND o.status<>'skipped') AS recurring,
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

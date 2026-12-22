INSERT INTO sync_clock VALUES (0);
CREATE UNIQUE INDEX item_environment ON connections(environment,item_id);
CREATE TRIGGER preserve_slots BEFORE DELETE ON connection_slots BEGIN
 SELECT RAISE(ABORT,'Connection slots are permanent');
END;
CREATE TRIGGER immutable_slots BEFORE UPDATE ON connection_slots BEGIN
 SELECT RAISE(ABORT,'Connection slots are permanent');
END;
CREATE TRIGGER original_description BEFORE UPDATE OF description ON transactions
WHEN old.description IS NOT new.description BEGIN
 SELECT RAISE(ABORT,'Original description is immutable');
END;

CREATE VIRTUAL TABLE transaction_search USING fts5(
 id UNINDEXED, description, merchant, notes, amount, tokenize='unicode61 remove_diacritics 2',prefix='2 3'
);
CREATE TRIGGER search_insert AFTER INSERT ON transactions WHEN new.deleted_at IS NULL BEGIN
 INSERT INTO transaction_search(rowid,id,description,merchant,notes,amount)
 VALUES(new.rowid,new.id,new.description,new.merchant,new.notes,
 printf('%d.%02d',abs(new.amount_cents)/100,abs(new.amount_cents)%100)||' '||new.amount_cents);
END;
CREATE TRIGGER search_edit AFTER UPDATE OF id,merchant,notes,amount_cents,deleted_at ON transactions BEGIN
 DELETE FROM transaction_search WHERE rowid=old.rowid;
 INSERT INTO transaction_search(rowid,id,description,merchant,notes,amount)
 SELECT new.rowid,new.id,new.description,new.merchant,new.notes,
 printf('%d.%02d',abs(new.amount_cents)/100,abs(new.amount_cents)%100)||' '||new.amount_cents
 WHERE new.deleted_at IS NULL;
END;
CREATE TRIGGER search_delete AFTER DELETE ON transactions BEGIN
 DELETE FROM transaction_search WHERE rowid=old.rowid;
END;
CREATE UNIQUE INDEX paired_out ON transfer_pairs(out_id) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX paired_in ON transfer_pairs(in_id) WHERE deleted_at IS NULL;

CREATE TRIGGER pair_insert BEFORE insert ON transfer_pairs
WHEN new.deleted_at IS NULL AND (new.out_id=new.in_id OR EXISTS(
 SELECT 1 FROM transfer_pairs WHERE deleted_at IS NULL AND id<>new.id
 AND (out_id=new.in_id OR in_id=new.out_id))) BEGIN
 SELECT RAISE(ABORT,'Transaction already paired');
END;

CREATE TRIGGER pair_update BEFORE update ON transfer_pairs
WHEN new.deleted_at IS NULL AND (new.out_id=new.in_id OR EXISTS(
 SELECT 1 FROM transfer_pairs WHERE deleted_at IS NULL AND id<>new.id
 AND (out_id=new.in_id OR in_id=new.out_id))) BEGIN
 SELECT RAISE(ABORT,'Transaction already paired');
END;

CREATE TRIGGER accounts_insert AFTER insert ON accounts BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE accounts SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER accounts_update AFTER UPDATE OF id,deleted_at,connection_id,provider_id,kind,name,mask,currency,balance_cents,as_of ON accounts BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE accounts SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER balance_snapshots_insert AFTER insert ON balance_snapshots BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE balance_snapshots SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER balance_snapshots_update AFTER UPDATE OF id,deleted_at,account_id,date,balance_cents,estimated ON balance_snapshots BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE balance_snapshots SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER budget_baselines_insert AFTER insert ON budget_baselines BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE budget_baselines SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER budget_baselines_update AFTER UPDATE OF id,deleted_at,category_id,from_month,amount_cents ON budget_baselines BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE budget_baselines SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER categories_insert AFTER insert ON categories BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE categories SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER categories_update AFTER UPDATE OF id,deleted_at,name,group_id,excluded,rollover_start_month ON categories BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE categories SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER connections_insert AFTER insert ON connections BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE connections SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER connections_update AFTER UPDATE OF id,deleted_at,environment,item_id,institution_id,name,connection_state,error,consent_expires_at ON connections BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE connections SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER dashboards_insert AFTER insert ON dashboards BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE dashboards SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER dashboards_update AFTER UPDATE OF id,deleted_at,name ON dashboards BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE dashboards SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER category_groups_insert AFTER insert ON category_groups BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE category_groups SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER category_groups_update AFTER UPDATE OF id,deleted_at,name,excluded ON category_groups BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE category_groups SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER holding_snapshots_insert AFTER insert ON holding_snapshots BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE holding_snapshots SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER holding_snapshots_update AFTER UPDATE OF id,deleted_at,account_id,date,security_id,quantity,price_cents,value_cents,cost_basis_cents ON holding_snapshots BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE holding_snapshots SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER investment_transactions_insert AFTER insert ON investment_transactions BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE investment_transactions SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER investment_transactions_update AFTER UPDATE OF id,deleted_at,account_id,date,security_id,quantity,price_cents,connection_id,provider_id,amount_cents,fees_cents,action,payload ON investment_transactions BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE investment_transactions SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER transaction_provider_links_insert AFTER insert ON transaction_provider_links BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE transaction_provider_links SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER transaction_provider_links_update AFTER UPDATE OF id,deleted_at,transaction_id,provider_transaction_id ON transaction_provider_links BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE transaction_provider_links SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER recurring_occurrences_insert AFTER insert ON recurring_occurrences BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE recurring_occurrences SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER recurring_occurrences_update AFTER UPDATE OF id,deleted_at,recurring_id,due_date,amount_cents,category_id,status,matched_transaction_id ON recurring_occurrences BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE recurring_occurrences SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER budget_overrides_insert AFTER insert ON budget_overrides BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE budget_overrides SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER budget_overrides_update AFTER UPDATE OF id,deleted_at,category_id,month,amount_cents ON budget_overrides BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE budget_overrides SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER transfer_pairs_insert AFTER insert ON transfer_pairs BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE transfer_pairs SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER transfer_pairs_update AFTER UPDATE OF id,deleted_at,out_id,in_id ON transfer_pairs BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE transfer_pairs SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER provider_transactions_insert AFTER insert ON provider_transactions BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE provider_transactions SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER provider_transactions_update AFTER UPDATE OF id,deleted_at,connection_id,provider_id,payload,pending_provider_id ON provider_transactions BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE provider_transactions SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER recurrings_insert AFTER insert ON recurrings BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE recurrings SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER recurrings_update AFTER UPDATE OF id,deleted_at,name,merchant,interval,amount_cents,expected_credit_cents,category_id,decision,price_changed ON recurrings BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE recurrings SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER rules_insert AFTER insert ON rules BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE rules SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER rules_update AFTER UPDATE OF id,deleted_at,name,priority,conditions,actions,stop ON rules BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE rules SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER securities_insert AFTER insert ON securities BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE securities SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER securities_update AFTER UPDATE OF id,deleted_at,connection_id,provider_id,name,ticker,currency ON securities BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE securities SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER settings_insert AFTER insert ON settings BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE settings SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER settings_update AFTER UPDATE OF id,deleted_at,budgeting_off,history_start_date,key_confirmed ON settings BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE settings SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER transaction_splits_insert AFTER insert ON transaction_splits BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE transaction_splits SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER transaction_splits_update AFTER UPDATE OF id,deleted_at,transaction_id,category_id,amount_cents,flagged,excluded ON transaction_splits BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE transaction_splits SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER ai_suggestions_insert AFTER insert ON ai_suggestions BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE ai_suggestions SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER ai_suggestions_update AFTER UPDATE OF id,deleted_at,transaction_id,category_id,decision,reason ON ai_suggestions BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE ai_suggestions SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER tags_insert AFTER insert ON tags BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE tags SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER tags_update AFTER UPDATE OF id,deleted_at,name ON tags BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE tags SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER transaction_tags_insert AFTER insert ON transaction_tags BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE transaction_tags SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER transaction_tags_update AFTER UPDATE OF id,deleted_at,transaction_id,tag_id ON transaction_tags BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE transaction_tags SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER transactions_insert AFTER insert ON transactions BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE transactions SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER transactions_update AFTER UPDATE OF id,deleted_at,account_id,date,amount_cents,description,merchant,merchant_source,notes,pending,category_id,category_source,plaid_primary,plaid_detailed,user_type,rule_type,type,excluded,voided,spread_months,pending_transaction_id,refund_of,needs_review,reviewed,flags ON transactions BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE transactions SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER saved_views_insert AFTER insert ON saved_views BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE saved_views SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER saved_views_update AFTER UPDATE OF id,deleted_at,name,filters ON saved_views BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE saved_views SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER dashboard_widgets_insert AFTER insert ON dashboard_widgets BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE dashboard_widgets SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;

CREATE TRIGGER dashboard_widgets_update AFTER UPDATE OF id,deleted_at,dashboard_id,position,config ON dashboard_widgets BEGIN
 UPDATE sync_clock SET seq=seq+1;
 UPDATE dashboard_widgets SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
END;
-- Backfill sequence numbers and FTS for a database stopped after migration zero.
UPDATE accounts SET deleted_at=deleted_at;
UPDATE balance_snapshots SET deleted_at=deleted_at;
UPDATE budget_baselines SET deleted_at=deleted_at;
UPDATE categories SET deleted_at=deleted_at;
UPDATE connections SET deleted_at=deleted_at;
UPDATE dashboards SET deleted_at=deleted_at;
UPDATE category_groups SET deleted_at=deleted_at;
UPDATE holding_snapshots SET deleted_at=deleted_at;
UPDATE investment_transactions SET deleted_at=deleted_at;
UPDATE transaction_provider_links SET deleted_at=deleted_at;
UPDATE recurring_occurrences SET deleted_at=deleted_at;
UPDATE budget_overrides SET deleted_at=deleted_at;
UPDATE transfer_pairs SET deleted_at=deleted_at;
UPDATE provider_transactions SET deleted_at=deleted_at;
UPDATE recurrings SET deleted_at=deleted_at;
UPDATE rules SET deleted_at=deleted_at;
UPDATE securities SET deleted_at=deleted_at;
UPDATE settings SET deleted_at=deleted_at;
UPDATE transaction_splits SET deleted_at=deleted_at;
UPDATE ai_suggestions SET deleted_at=deleted_at;
UPDATE tags SET deleted_at=deleted_at;
UPDATE transaction_tags SET deleted_at=deleted_at;
UPDATE transactions SET deleted_at=deleted_at;
UPDATE saved_views SET deleted_at=deleted_at;
UPDATE dashboard_widgets SET deleted_at=deleted_at;

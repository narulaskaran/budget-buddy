CREATE INDEX recent_transactions ON transactions(date DESC,id ASC) WHERE deleted_at IS NULL;
CREATE INDEX tag_links ON transaction_tags(tag_id) WHERE deleted_at IS NULL;
INSERT INTO sync_clock(seq) VALUES (0);
CREATE UNIQUE INDEX item_environment ON connections(environment,item_id) WHERE deleted_at IS NULL;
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
 id UNINDEXED, description, merchant, notes, amount, tokenize='unicode61 remove_diacritics 2',prefix='1 2 3'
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


CREATE TRIGGER accounts_guard BEFORE UPDATE OF sync_seq ON accounts
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER accounts_insert AFTER insert ON accounts
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE accounts SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER accounts_update AFTER update ON accounts
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE accounts SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE accounts SET deleted_at=deleted_at;

CREATE TRIGGER balance_snapshots_guard BEFORE UPDATE OF sync_seq ON balance_snapshots
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER balance_snapshots_insert AFTER insert ON balance_snapshots
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE balance_snapshots SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER balance_snapshots_update AFTER update ON balance_snapshots
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE balance_snapshots SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE balance_snapshots SET deleted_at=deleted_at;

CREATE TRIGGER budget_baselines_guard BEFORE UPDATE OF sync_seq ON budget_baselines
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER budget_baselines_insert AFTER insert ON budget_baselines
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE budget_baselines SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER budget_baselines_update AFTER update ON budget_baselines
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE budget_baselines SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE budget_baselines SET deleted_at=deleted_at;

CREATE TRIGGER categories_guard BEFORE UPDATE OF sync_seq ON categories
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER categories_insert AFTER insert ON categories
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE categories SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER categories_update AFTER update ON categories
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE categories SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE categories SET deleted_at=deleted_at;

CREATE TRIGGER category_provider_keys_guard BEFORE UPDATE OF sync_seq ON category_provider_keys
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER category_provider_keys_insert AFTER insert ON category_provider_keys
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE category_provider_keys SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER category_provider_keys_update AFTER update ON category_provider_keys
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE category_provider_keys SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE category_provider_keys SET deleted_at=deleted_at;

CREATE TRIGGER connections_guard BEFORE UPDATE OF sync_seq ON connections
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER connections_insert AFTER insert ON connections
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE connections SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER connections_update AFTER update ON connections
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE connections SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE connections SET deleted_at=deleted_at;

CREATE TRIGGER dashboards_guard BEFORE UPDATE OF sync_seq ON dashboards
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER dashboards_insert AFTER insert ON dashboards
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE dashboards SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER dashboards_update AFTER update ON dashboards
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE dashboards SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE dashboards SET deleted_at=deleted_at;

CREATE TRIGGER group_provider_keys_guard BEFORE UPDATE OF sync_seq ON group_provider_keys
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER group_provider_keys_insert AFTER insert ON group_provider_keys
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE group_provider_keys SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER group_provider_keys_update AFTER update ON group_provider_keys
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE group_provider_keys SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE group_provider_keys SET deleted_at=deleted_at;

CREATE TRIGGER category_groups_guard BEFORE UPDATE OF sync_seq ON category_groups
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER category_groups_insert AFTER insert ON category_groups
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE category_groups SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER category_groups_update AFTER update ON category_groups
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE category_groups SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE category_groups SET deleted_at=deleted_at;

CREATE TRIGGER holding_snapshots_guard BEFORE UPDATE OF sync_seq ON holding_snapshots
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER holding_snapshots_insert AFTER insert ON holding_snapshots
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE holding_snapshots SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER holding_snapshots_update AFTER update ON holding_snapshots
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE holding_snapshots SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE holding_snapshots SET deleted_at=deleted_at;

CREATE TRIGGER investment_transactions_guard BEFORE UPDATE OF sync_seq ON investment_transactions
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER investment_transactions_insert AFTER insert ON investment_transactions
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE investment_transactions SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER investment_transactions_update AFTER update ON investment_transactions
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE investment_transactions SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE investment_transactions SET deleted_at=deleted_at;

CREATE TRIGGER transaction_provider_links_guard BEFORE UPDATE OF sync_seq ON transaction_provider_links
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER transaction_provider_links_insert AFTER insert ON transaction_provider_links
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE transaction_provider_links SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER transaction_provider_links_update AFTER update ON transaction_provider_links
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE transaction_provider_links SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE transaction_provider_links SET deleted_at=deleted_at;

CREATE TRIGGER recurring_occurrences_guard BEFORE UPDATE OF sync_seq ON recurring_occurrences
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER recurring_occurrences_insert AFTER insert ON recurring_occurrences
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE recurring_occurrences SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER recurring_occurrences_update AFTER update ON recurring_occurrences
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE recurring_occurrences SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE recurring_occurrences SET deleted_at=deleted_at;

CREATE TRIGGER budget_overrides_guard BEFORE UPDATE OF sync_seq ON budget_overrides
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER budget_overrides_insert AFTER insert ON budget_overrides
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE budget_overrides SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER budget_overrides_update AFTER update ON budget_overrides
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE budget_overrides SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE budget_overrides SET deleted_at=deleted_at;

CREATE TRIGGER transfer_pairs_guard BEFORE UPDATE OF sync_seq ON transfer_pairs
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER transfer_pairs_insert AFTER insert ON transfer_pairs
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE transfer_pairs SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER transfer_pairs_update AFTER update ON transfer_pairs
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE transfer_pairs SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE transfer_pairs SET deleted_at=deleted_at;

CREATE TRIGGER provider_transactions_guard BEFORE UPDATE OF sync_seq ON provider_transactions
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER provider_transactions_insert AFTER insert ON provider_transactions
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE provider_transactions SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER provider_transactions_update AFTER update ON provider_transactions
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE provider_transactions SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE provider_transactions SET deleted_at=deleted_at;

CREATE TRIGGER recurrings_guard BEFORE UPDATE OF sync_seq ON recurrings
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER recurrings_insert AFTER insert ON recurrings
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE recurrings SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER recurrings_update AFTER update ON recurrings
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE recurrings SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE recurrings SET deleted_at=deleted_at;

CREATE TRIGGER rules_guard BEFORE UPDATE OF sync_seq ON rules
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER rules_insert AFTER insert ON rules
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE rules SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER rules_update AFTER update ON rules
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE rules SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE rules SET deleted_at=deleted_at;

CREATE TRIGGER securities_guard BEFORE UPDATE OF sync_seq ON securities
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER securities_insert AFTER insert ON securities
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE securities SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER securities_update AFTER update ON securities
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE securities SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE securities SET deleted_at=deleted_at;

CREATE TRIGGER settings_guard BEFORE UPDATE OF sync_seq ON settings
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER settings_insert AFTER insert ON settings
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE settings SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER settings_update AFTER update ON settings
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE settings SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE settings SET deleted_at=deleted_at;

CREATE TRIGGER transaction_splits_guard BEFORE UPDATE OF sync_seq ON transaction_splits
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER transaction_splits_insert AFTER insert ON transaction_splits
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE transaction_splits SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER transaction_splits_update AFTER update ON transaction_splits
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE transaction_splits SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE transaction_splits SET deleted_at=deleted_at;

CREATE TRIGGER ai_suggestions_guard BEFORE UPDATE OF sync_seq ON ai_suggestions
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER ai_suggestions_insert AFTER insert ON ai_suggestions
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE ai_suggestions SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER ai_suggestions_update AFTER update ON ai_suggestions
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE ai_suggestions SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE ai_suggestions SET deleted_at=deleted_at;

CREATE TRIGGER tags_guard BEFORE UPDATE OF sync_seq ON tags
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER tags_insert AFTER insert ON tags
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE tags SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER tags_update AFTER update ON tags
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE tags SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE tags SET deleted_at=deleted_at;

CREATE TRIGGER transaction_tags_guard BEFORE UPDATE OF sync_seq ON transaction_tags
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER transaction_tags_insert AFTER insert ON transaction_tags
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE transaction_tags SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER transaction_tags_update AFTER update ON transaction_tags
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE transaction_tags SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE transaction_tags SET deleted_at=deleted_at;

CREATE TRIGGER transactions_guard BEFORE UPDATE OF sync_seq ON transactions
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER transactions_insert AFTER insert ON transactions
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE transactions SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER transactions_update AFTER update ON transactions
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE transactions SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE transactions SET deleted_at=deleted_at;

CREATE TRIGGER saved_views_guard BEFORE UPDATE OF sync_seq ON saved_views
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER saved_views_insert AFTER insert ON saved_views
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE saved_views SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER saved_views_update AFTER update ON saved_views
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE saved_views SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE saved_views SET deleted_at=deleted_at;

CREATE TRIGGER dashboard_widgets_guard BEFORE UPDATE OF sync_seq ON dashboard_widgets
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 SELECT RAISE(ABORT,'sync_seq is managed by the database');
END;
CREATE TRIGGER dashboard_widgets_insert AFTER insert ON dashboard_widgets
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE dashboard_widgets SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
CREATE TRIGGER dashboard_widgets_update AFTER update ON dashboard_widgets
WHEN (SELECT writing FROM sync_clock)=0 BEGIN
 UPDATE sync_clock SET seq=seq+1,writing=1;
 UPDATE dashboard_widgets SET sync_seq=(SELECT seq FROM sync_clock) WHERE rowid=new.rowid;
 UPDATE sync_clock SET writing=0;
END;
UPDATE dashboard_widgets SET deleted_at=deleted_at;

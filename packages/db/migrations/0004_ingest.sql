-- Connector fields the earlier schema could not hold, plus a durable pending-ask
-- flag that typing reads so a later retype cannot wipe the review.
ALTER TABLE securities ADD COLUMN cash_equivalent integer NOT NULL DEFAULT 0 CONSTRAINT valid_cash_equivalent CHECK(cash_equivalent IN (0,1));
ALTER TABLE investment_transactions ADD COLUMN name text;
ALTER TABLE investment_transactions ADD COLUMN subtype text;
ALTER TABLE transactions ADD COLUMN pending_ask integer NOT NULL DEFAULT 0 CONSTRAINT valid_pending_ask CHECK(pending_ask IN (0,1));

-- SQLite cannot drop NOT NULL in place. Rebuild holding_snapshots so a missing
-- value stays unknown.
CREATE TABLE `holding_snapshots_new` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`account_id` text NOT NULL,
	`date` text NOT NULL,
	`security_id` text,
	`quantity` text,
	`price_cents` integer,
	`value_cents` integer,
	`cost_basis_cents` integer,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`security_id`) REFERENCES `securities`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*')),
	CONSTRAINT "valid_date" CHECK("date" is null or (length("date")=10 and date("date",'+0 days') is "date" and "date">='0001-01-01')),
	CONSTRAINT "decimal_quantity" CHECK(quantity is null or (json_valid(quantity) and json_type(quantity) in ('integer','real') and quantity not glob '*[^0-9.-]*')),
	CONSTRAINT "valid_price_cents" CHECK("price_cents" is null or (typeof("price_cents")='integer' and abs("price_cents")<=1000000000000)),
	CONSTRAINT "valid_value_cents" CHECK("value_cents" is null or (typeof("value_cents")='integer' and abs("value_cents")<=1000000000000)),
	CONSTRAINT "valid_cost_basis_cents" CHECK("cost_basis_cents" is null or (typeof("cost_basis_cents")='integer' and abs("cost_basis_cents")<=1000000000000))
);
INSERT INTO holding_snapshots_new(id,sync_seq,deleted_at,account_id,date,security_id,quantity,price_cents,value_cents,cost_basis_cents)
SELECT id,sync_seq,deleted_at,account_id,date,security_id,quantity,price_cents,value_cents,cost_basis_cents FROM holding_snapshots;
DROP TABLE holding_snapshots;
ALTER TABLE holding_snapshots_new RENAME TO holding_snapshots;
CREATE UNIQUE INDEX `cash_holding_day` ON `holding_snapshots` (`account_id`,`date`) WHERE security_id is null and deleted_at is null;
CREATE UNIQUE INDEX `holding_day` ON `holding_snapshots` (`account_id`,`date`,`security_id`) WHERE deleted_at is null;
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
-- Reviewing a row settles the question a pending match left open.
DROP TRIGGER typing_transaction_update;
CREATE TRIGGER typing_transaction_update AFTER UPDATE OF id,account_id,date,amount_cents,merchant,pending,category_id,category_source,plaid_primary,plaid_detailed,user_type,rule_type,excluded,voided,reviewed,deleted_at,pending_transaction_id ON transactions
WHEN old.id IS NOT new.id OR old.account_id IS NOT new.account_id OR old.date IS NOT new.date OR old.amount_cents IS NOT new.amount_cents OR old.merchant IS NOT new.merchant OR old.pending IS NOT new.pending OR old.category_id IS NOT new.category_id OR old.category_source IS NOT new.category_source OR old.plaid_primary IS NOT new.plaid_primary OR old.plaid_detailed IS NOT new.plaid_detailed OR old.user_type IS NOT new.user_type OR old.rule_type IS NOT new.rule_type OR old.excluded IS NOT new.excluded OR old.voided IS NOT new.voided OR old.reviewed IS NOT new.reviewed OR old.deleted_at IS NOT new.deleted_at OR old.pending_transaction_id IS NOT new.pending_transaction_id BEGIN
 INSERT INTO typing_queue VALUES(old.id,old.account_id,old.merchant,old.date,old.amount_cents);
 INSERT INTO typing_queue VALUES(new.id,new.account_id,new.merchant,new.date,new.amount_cents);
 INSERT INTO typing_queue SELECT id,account_id,merchant,date,amount_cents FROM transactions WHERE id IN (old.pending_transaction_id,new.pending_transaction_id);
END;

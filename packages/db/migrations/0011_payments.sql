CREATE TABLE `mailbox` (
	`id` integer PRIMARY KEY NOT NULL,
	`address` text NOT NULL,
	`ciphertext` text NOT NULL,
	`connected_at` text NOT NULL,
	`checked_at` text,
	`read_to` integer,
	`unsigned` integer DEFAULT 0 NOT NULL,
	`error` text,
	`sign_in_again` integer DEFAULT false NOT NULL,
	CONSTRAINT "one_mailbox" CHECK(id=1)
);

CREATE TABLE `venmo_matches` (
	`transaction_id` text PRIMARY KEY NOT NULL,
	`payment_id` text,
	`chosen` integer DEFAULT false NOT NULL,
	`name` text,
	`bank_name` text,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`payment_id`) REFERENCES `venmo_payments`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX `venmo_matches_payment_id_unique` ON `venmo_matches` (`payment_id`);
CREATE TABLE `venmo_payments` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`message_id` text NOT NULL,
	`payment_id` text,
	`kind` text NOT NULL,
	`person` text,
	`note` text,
	`amount_cents` integer NOT NULL,
	`source` text NOT NULL,
	`at` text NOT NULL,
	`date` text NOT NULL,
	CONSTRAINT "valid_kind" CHECK(kind in ('paid','received','cash-out')),
	CONSTRAINT "valid_source" CHECK(source in ('bank','balance')),
	CONSTRAINT "valid_amount" CHECK(typeof(amount_cents)='integer' and amount_cents>0)
);

CREATE UNIQUE INDEX `venmo_payments_message_id_unique` ON `venmo_payments` (`message_id`);
CREATE UNIQUE INDEX `venmo_payments_payment_id_unique` ON `venmo_payments` (`payment_id`);
ALTER TABLE `transactions` ADD `bank_note` text;

-- What a payment was for is found like the user's own note.
DROP TRIGGER search_insert;
CREATE TRIGGER search_insert AFTER INSERT ON transactions WHEN new.deleted_at IS NULL BEGIN
 INSERT INTO transaction_search(rowid,id,description,merchant,notes,amount)
 VALUES(new.rowid,new.id,new.description,new.merchant,trim(coalesce(new.notes,'')||' '||coalesce(new.bank_note,'')),
 printf('%d.%02d',abs(new.amount_cents)/100,abs(new.amount_cents)%100)||' '||new.amount_cents);
END;
DROP TRIGGER search_edit;
CREATE TRIGGER search_edit AFTER UPDATE OF id,merchant,notes,bank_note,amount_cents,deleted_at ON transactions BEGIN
 DELETE FROM transaction_search WHERE rowid=old.rowid;
 INSERT INTO transaction_search(rowid,id,description,merchant,notes,amount)
 SELECT new.rowid,new.id,new.description,new.merchant,trim(coalesce(new.notes,'')||' '||coalesce(new.bank_note,'')),
 printf('%d.%02d',abs(new.amount_cents)/100,abs(new.amount_cents)%100)||' '||new.amount_cents
 WHERE new.deleted_at IS NULL;
END;

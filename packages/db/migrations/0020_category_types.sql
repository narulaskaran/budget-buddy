ALTER TABLE `category_groups` ADD `type` text DEFAULT 'regular' NOT NULL CONSTRAINT "valid_type" CHECK("type" in ('regular','income','transfer'));
--> statement-breakpoint
-- A category that only holds card payments joins the bank's transfers, if the
-- group it is in has other things too.
UPDATE categories SET position=(
  SELECT coalesce(max(o.position),-1)+1 FROM categories o
  JOIN group_provider_keys k ON k.group_id=o.group_id AND k.deleted_at IS NULL AND k.provider_key='TRANSFER_OUT'
  WHERE o.deleted_at IS NULL
 ), group_id=(
  SELECT k.group_id FROM group_provider_keys k JOIN category_groups g ON g.id=k.group_id
  WHERE k.provider_key='TRANSFER_OUT' AND k.deleted_at IS NULL AND g.deleted_at IS NULL
 )
WHERE deleted_at IS NULL
AND (SELECT min(k.provider_key LIKE '%CREDIT_CARD_PAYMENT') FROM category_provider_keys k
 WHERE k.category_id=categories.id AND k.deleted_at IS NULL)=1
AND (SELECT min(k.provider_key LIKE '%CREDIT_CARD_PAYMENT' OR k.provider_key GLOB 'TRANSFER_*')
 FROM categories o JOIN category_provider_keys k ON k.category_id=o.id AND k.deleted_at IS NULL
 WHERE o.group_id=categories.group_id AND o.deleted_at IS NULL)=0
AND (SELECT min(k.provider_key LIKE '%CREDIT_CARD_PAYMENT' OR k.provider_key GLOB 'TRANSFER_*')
 FROM group_provider_keys t JOIN category_groups g ON g.id=t.group_id AND g.deleted_at IS NULL
 JOIN categories o ON o.group_id=g.id AND o.deleted_at IS NULL
 JOIN category_provider_keys k ON k.category_id=o.id AND k.deleted_at IS NULL
 WHERE t.provider_key='TRANSFER_OUT' AND t.deleted_at IS NULL)=1;
--> statement-breakpoint
-- A group is for income or transfers when that is all the bank files there.
UPDATE category_groups SET type=CASE
 WHEN (SELECT min(k.provider_key='INCOME' OR k.provider_key GLOB 'INCOME_*')
  FROM categories c JOIN category_provider_keys k ON k.category_id=c.id AND k.deleted_at IS NULL
  WHERE c.group_id=category_groups.id AND c.deleted_at IS NULL)=1 THEN 'income'
 WHEN (SELECT min(k.provider_key LIKE '%CREDIT_CARD_PAYMENT' OR k.provider_key GLOB 'TRANSFER_*')
  FROM categories c JOIN category_provider_keys k ON k.category_id=c.id AND k.deleted_at IS NULL
  WHERE c.group_id=category_groups.id AND c.deleted_at IS NULL)=1 THEN 'transfer'
 ELSE 'regular' END
WHERE deleted_at IS NULL;
--> statement-breakpoint
-- A guessed transfer needs no category.
CREATE TABLE `__new_guesses` (
	`transaction_id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`type_confidence` real NOT NULL,
	`category_id` text,
	`category_confidence` real NOT NULL,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_guess" CHECK(type in ('regular','income','transfer'))
);
--> statement-breakpoint
INSERT INTO `__new_guesses`("transaction_id", "type", "type_confidence", "category_id", "category_confidence") SELECT "transaction_id", "type", "type_confidence", "category_id", "category_confidence" FROM `guesses`;
--> statement-breakpoint
DROP TABLE `guesses`;
--> statement-breakpoint
ALTER TABLE `__new_guesses` RENAME TO `guesses`;
--> statement-breakpoint
CREATE TRIGGER typing_guess_insert AFTER INSERT ON guesses BEGIN
 INSERT INTO typing_queue SELECT id,account_id,merchant,date,amount_cents FROM transactions WHERE id=new.transaction_id;
END;
--> statement-breakpoint
CREATE TRIGGER typing_guess_delete AFTER DELETE ON guesses BEGIN
 INSERT INTO typing_queue SELECT id,account_id,merchant,date,amount_cents FROM transactions WHERE id=old.transaction_id;
END;
--> statement-breakpoint
-- It learns again, this time within each type.
UPDATE classifier SET seq=NULL;

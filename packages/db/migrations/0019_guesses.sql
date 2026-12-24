CREATE TABLE `classifier` (
	`id` integer PRIMARY KEY NOT NULL,
	`enabled` integer NOT NULL,
	`seq` integer,
	`learned_at` text,
	`type_labels` integer DEFAULT 0 NOT NULL,
	`category_labels` integer DEFAULT 0 NOT NULL,
	CONSTRAINT "one_classifier" CHECK(id=1)
);
--> statement-breakpoint
CREATE TABLE `guess_seeds` (
	`transaction_id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`type_confidence` real NOT NULL,
	`category_id` text NOT NULL,
	`category_confidence` real NOT NULL,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_seed" CHECK(type in ('regular','income','transfer'))
);
--> statement-breakpoint
CREATE TABLE `guesses` (
	`transaction_id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`type_confidence` real NOT NULL,
	`category_id` text NOT NULL,
	`category_confidence` real NOT NULL,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_guess" CHECK(type in ('regular','income','transfer'))
);

--> statement-breakpoint
CREATE TRIGGER typing_guess_insert AFTER INSERT ON guesses BEGIN
 INSERT INTO typing_queue SELECT id,account_id,merchant,date,amount_cents FROM transactions WHERE id=new.transaction_id;
END;
--> statement-breakpoint
CREATE TRIGGER typing_guess_delete AFTER DELETE ON guesses BEGIN
 INSERT INTO typing_queue SELECT id,account_id,merchant,date,amount_cents FROM transactions WHERE id=old.transaction_id;
END;

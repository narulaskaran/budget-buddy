CREATE TABLE `webhook` (
	`id` integer PRIMARY KEY NOT NULL,
	`shown` text NOT NULL,
	`ciphertext` text NOT NULL,
	`connected_at` text NOT NULL,
	CONSTRAINT "one_webhook" CHECK(id=1)
);
--> statement-breakpoint
CREATE TABLE `webhook_events` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`subject` text NOT NULL,
	`type` text NOT NULL,
	`data` text NOT NULL,
	`created_at` text NOT NULL,
	`due_at` integer NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`error` text,
	`sent_at` text,
	`closed_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `one_open_event` ON `webhook_events` (`subject`) WHERE closed_at is null;
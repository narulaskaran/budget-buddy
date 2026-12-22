ALTER TABLE `recurrings` ADD COLUMN `anchor_day` integer;--> statement-breakpoint
ALTER TABLE `recurrings` ADD COLUMN `anchor_day2` integer;--> statement-breakpoint
ALTER TABLE `recurrings` ADD COLUMN `anchor_date` text CONSTRAINT valid_anchor_date CHECK("anchor_date" is null or (length("anchor_date")=10 and date("anchor_date",'+0 days') is "anchor_date" and "anchor_date">='0001-01-01'));--> statement-breakpoint
ALTER TABLE `recurrings` ADD COLUMN `amount_varies` integer DEFAULT false NOT NULL CONSTRAINT valid_amount_varies CHECK("amount_varies" in (0,1));--> statement-breakpoint
ALTER TABLE `recurrings` ADD COLUMN `next_date` text CONSTRAINT valid_next_date CHECK("next_date" is null or (length("next_date")=10 and date("next_date",'+0 days') is "next_date" and "next_date">='0001-01-01'));

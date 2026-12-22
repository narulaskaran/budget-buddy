ALTER TABLE `audit_batches` ADD `undoes` text;--> statement-breakpoint
CREATE INDEX `undone` ON `audit_batches` (`undoes`) WHERE undoes is not null;
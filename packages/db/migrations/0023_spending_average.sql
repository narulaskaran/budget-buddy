ALTER TABLE `settings` ADD COLUMN `average_months` integer DEFAULT 6 NOT NULL CONSTRAINT "valid_average_months" CHECK ("average_months" in (3,6,12));

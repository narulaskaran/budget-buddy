CREATE TABLE `accounts` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`connection_id` text,
	`provider_id` text,
	`kind` text NOT NULL,
	`name` text,
	`user_name` text,
	`closed_date` text,
	`credit_limit_cents` integer,
	`available_balance_cents` integer,
	`mask` text,
	`currency` text DEFAULT 'USD' NOT NULL,
	`balance_cents` integer,
	`as_of` text,
	FOREIGN KEY (`connection_id`) REFERENCES `connections`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*')),
	CONSTRAINT "valid_kind" CHECK("kind" is null or ("kind" in ('checking','savings','cash','credit','loan','investment','property','other'))),
	CONSTRAINT "valid_closed_date" CHECK("closed_date" is null or (length("closed_date")=10 and date("closed_date",'+0 days') is "closed_date" and "closed_date">='0001-01-01')),
	CONSTRAINT "valid_credit_limit_cents" CHECK("credit_limit_cents" is null or (typeof("credit_limit_cents")='integer' and abs("credit_limit_cents")<=1000000000000)),
	CONSTRAINT "valid_available_balance_cents" CHECK("available_balance_cents" is null or (typeof("available_balance_cents")='integer' and abs("available_balance_cents")<=1000000000000)),
	CONSTRAINT "valid_balance_cents" CHECK("balance_cents" is null or (typeof("balance_cents")='integer' and abs("balance_cents")<=1000000000000)),
	CONSTRAINT "account_owner" CHECK(provider_id is null or connection_id is not null)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `account_provider` ON `accounts` (`connection_id`,`provider_id`) WHERE deleted_at is null;--> statement-breakpoint
CREATE TABLE `audit_log` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`batch_id` text NOT NULL,
	`actor` text NOT NULL,
	`entity` text NOT NULL,
	`row_id` text NOT NULL,
	`field` text NOT NULL,
	`before` text NOT NULL,
	`after` text NOT NULL,
	FOREIGN KEY (`batch_id`) REFERENCES `audit_batches`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*')),
	CONSTRAINT "valid_actor" CHECK("actor" is null or ("actor" in ('user','rule','agent','sync')))
);
--> statement-breakpoint
CREATE INDEX `by_batch` ON `audit_log` (`batch_id`);--> statement-breakpoint
CREATE INDEX `by_field` ON `audit_log` (`entity`,`row_id`,`field`);--> statement-breakpoint
CREATE TABLE `balance_snapshots` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`account_id` text NOT NULL,
	`date` text NOT NULL,
	`balance_cents` integer,
	`estimated` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*')),
	CONSTRAINT "valid_date" CHECK("date" is null or (length("date")=10 and date("date",'+0 days') is "date" and "date">='0001-01-01')),
	CONSTRAINT "valid_balance_cents" CHECK("balance_cents" is null or (typeof("balance_cents")='integer' and abs("balance_cents")<=1000000000000)),
	CONSTRAINT "valid_estimated" CHECK("estimated" is null or ("estimated" in (0,1)))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `balance_day` ON `balance_snapshots` (`account_id`,`date`) WHERE deleted_at is null;--> statement-breakpoint
CREATE TABLE `budget_baselines` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`category_id` text NOT NULL,
	`from_month` text NOT NULL,
	`amount_cents` integer NOT NULL,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*')),
	CONSTRAINT "valid_from_month" CHECK("from_month" is null or (length("from_month")=7 and date("from_month"||'-01') is ("from_month"||'-01') and "from_month">='0001-01')),
	CONSTRAINT "valid_amount_cents" CHECK("amount_cents" is null or (typeof("amount_cents")='integer' and abs("amount_cents")<=1000000000000))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `baseline_month` ON `budget_baselines` (`category_id`,`from_month`) WHERE deleted_at is null;--> statement-breakpoint
CREATE TABLE `audit_batches` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`actor` text NOT NULL,
	`actor_id` text,
	`created_at` text NOT NULL,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*')),
	CONSTRAINT "valid_actor" CHECK("actor" is null or ("actor" in ('user','rule','agent','sync')))
);
--> statement-breakpoint
CREATE TABLE `categories` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`name` text NOT NULL,
	`emoji` text,
	`colour` text,
	`position` integer DEFAULT 0 NOT NULL,
	`group_id` text NOT NULL,
	`excluded` integer DEFAULT false NOT NULL,
	`rollover_start_month` text,
	FOREIGN KEY (`group_id`) REFERENCES `category_groups`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*')),
	CONSTRAINT "valid_excluded" CHECK("excluded" is null or ("excluded" in (0,1))),
	CONSTRAINT "valid_rollover_start_month" CHECK("rollover_start_month" is null or (length("rollover_start_month")=7 and date("rollover_start_month"||'-01') is ("rollover_start_month"||'-01') and "rollover_start_month">='0001-01'))
);
--> statement-breakpoint
CREATE TABLE `category_provider_keys` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`provider_key` text NOT NULL,
	`category_id` text NOT NULL,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `category_key` ON `category_provider_keys` (`provider_key`) WHERE deleted_at is null;--> statement-breakpoint
CREATE TABLE `sync_clock` (
	`seq` integer NOT NULL,
	`writing` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `connections` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`environment` text NOT NULL,
	`item_id` text,
	`institution_id` text,
	`name` text,
	`connection_state` text DEFAULT 'active' NOT NULL,
	`error` text,
	`consent_expires_at` text,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*')),
	CONSTRAINT "valid_environment" CHECK("environment" is null or ("environment" in ('mock','sandbox','production'))),
	CONSTRAINT "valid_connection_state" CHECK("connection_state" is null or ("connection_state" in ('active','broken','disconnected','removed','unresolved')))
);
--> statement-breakpoint
CREATE TABLE `sync_cursors` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`connection_id` text NOT NULL,
	`cursor` text,
	`revision` integer DEFAULT 0 NOT NULL,
	`last_sync_at` text,
	`history_complete` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `connections`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*')),
	CONSTRAINT "valid_history_complete" CHECK("history_complete" is null or ("history_complete" in (0,1)))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sync_cursors_connection_id_unique` ON `sync_cursors` (`connection_id`);--> statement-breakpoint
CREATE TABLE `dashboards` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`name` text NOT NULL,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*'))
);
--> statement-breakpoint
CREATE TABLE `group_provider_keys` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`provider_key` text NOT NULL,
	`group_id` text NOT NULL,
	FOREIGN KEY (`group_id`) REFERENCES `category_groups`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `group_key` ON `group_provider_keys` (`provider_key`) WHERE deleted_at is null;--> statement-breakpoint
CREATE TABLE `category_groups` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`name` text NOT NULL,
	`emoji` text,
	`colour` text,
	`position` integer DEFAULT 0 NOT NULL,
	`excluded` integer DEFAULT false NOT NULL,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*')),
	CONSTRAINT "valid_excluded" CHECK("excluded" is null or ("excluded" in (0,1)))
);
--> statement-breakpoint
CREATE TABLE `holding_snapshots` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`account_id` text NOT NULL,
	`date` text NOT NULL,
	`security_id` text,
	`quantity` text,
	`price_cents` integer,
	`value_cents` integer NOT NULL,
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
--> statement-breakpoint
CREATE UNIQUE INDEX `cash_holding_day` ON `holding_snapshots` (`account_id`,`date`) WHERE security_id is null and deleted_at is null;--> statement-breakpoint
CREATE UNIQUE INDEX `holding_day` ON `holding_snapshots` (`account_id`,`date`,`security_id`) WHERE deleted_at is null;--> statement-breakpoint
CREATE TABLE `investment_transactions` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`account_id` text NOT NULL,
	`date` text NOT NULL,
	`security_id` text,
	`quantity` text,
	`price_cents` integer,
	`connection_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`fees_cents` integer,
	`action` text,
	`payload` text,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`security_id`) REFERENCES `securities`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`connection_id`) REFERENCES `connections`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*')),
	CONSTRAINT "valid_date" CHECK("date" is null or (length("date")=10 and date("date",'+0 days') is "date" and "date">='0001-01-01')),
	CONSTRAINT "decimal_quantity" CHECK(quantity is null or (json_valid(quantity) and json_type(quantity) in ('integer','real') and quantity not glob '*[^0-9.-]*')),
	CONSTRAINT "valid_price_cents" CHECK("price_cents" is null or (typeof("price_cents")='integer' and abs("price_cents")<=1000000000000)),
	CONSTRAINT "valid_amount_cents" CHECK("amount_cents" is null or (typeof("amount_cents")='integer' and abs("amount_cents")<=1000000000000)),
	CONSTRAINT "valid_fees_cents" CHECK("fees_cents" is null or (typeof("fees_cents")='integer' and abs("fees_cents")<=1000000000000))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `investment_provider` ON `investment_transactions` (`connection_id`,`provider_id`) WHERE deleted_at is null;--> statement-breakpoint
CREATE INDEX `investment_date` ON `investment_transactions` (`account_id`,`date`);--> statement-breakpoint
CREATE TABLE `transaction_provider_links` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`transaction_id` text NOT NULL,
	`provider_transaction_id` text NOT NULL,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`provider_transaction_id`) REFERENCES `provider_transactions`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `provider_link` ON `transaction_provider_links` (`provider_transaction_id`) WHERE deleted_at is null;--> statement-breakpoint
CREATE INDEX `linked` ON `transaction_provider_links` (`transaction_id`);--> statement-breakpoint
CREATE TABLE `recurring_occurrences` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`recurring_id` text NOT NULL,
	`due_date` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`category_id` text,
	`status` text DEFAULT 'expected' NOT NULL,
	`matched_transaction_id` text,
	FOREIGN KEY (`recurring_id`) REFERENCES `recurrings`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`matched_transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*')),
	CONSTRAINT "valid_due_date" CHECK("due_date" is null or (length("due_date")=10 and date("due_date",'+0 days') is "due_date" and "due_date">='0001-01-01')),
	CONSTRAINT "valid_amount_cents" CHECK("amount_cents" is null or (typeof("amount_cents")='integer' and abs("amount_cents")<=1000000000000)),
	CONSTRAINT "valid_status" CHECK("status" is null or ("status" in ('expected','matched','skipped','overdue')))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `one_match` ON `recurring_occurrences` (`matched_transaction_id`) WHERE deleted_at is null;--> statement-breakpoint
CREATE INDEX `due` ON `recurring_occurrences` (`due_date`);--> statement-breakpoint
CREATE TABLE `budget_overrides` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`category_id` text NOT NULL,
	`month` text NOT NULL,
	`amount_cents` integer NOT NULL,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*')),
	CONSTRAINT "valid_month" CHECK("month" is null or (length("month")=7 and date("month"||'-01') is ("month"||'-01') and "month">='0001-01')),
	CONSTRAINT "valid_amount_cents" CHECK("amount_cents" is null or (typeof("amount_cents")='integer' and abs("amount_cents")<=1000000000000))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `override_month` ON `budget_overrides` (`category_id`,`month`) WHERE deleted_at is null;--> statement-breakpoint
CREATE TABLE `transfer_pairs` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`out_id` text NOT NULL,
	`in_id` text NOT NULL,
	FOREIGN KEY (`out_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`in_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*'))
);
--> statement-breakpoint
CREATE TABLE `provider_transactions` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`connection_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`payload` text NOT NULL,
	`pending_provider_id` text,
	FOREIGN KEY (`connection_id`) REFERENCES `connections`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `transaction_provider` ON `provider_transactions` (`connection_id`,`provider_id`) WHERE deleted_at is null;--> statement-breakpoint
CREATE INDEX `provider_pending` ON `provider_transactions` (`connection_id`,`pending_provider_id`);--> statement-breakpoint
CREATE TABLE `recurrings` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`name` text NOT NULL,
	`merchant` text,
	`interval` text,
	`amount_cents` integer,
	`expected_credit_cents` integer,
	`category_id` text,
	`decision` text,
	`price_changed` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*')),
	CONSTRAINT "valid_amount_cents" CHECK("amount_cents" is null or (typeof("amount_cents")='integer' and abs("amount_cents")<=1000000000000)),
	CONSTRAINT "valid_expected_credit_cents" CHECK("expected_credit_cents" is null or (typeof("expected_credit_cents")='integer' and abs("expected_credit_cents")<=1000000000000)),
	CONSTRAINT "valid_decision" CHECK("decision" is null or ("decision" in ('suggested','confirmed','dismissed'))),
	CONSTRAINT "valid_price_changed" CHECK("price_changed" is null or ("price_changed" in (0,1)))
);
--> statement-breakpoint
CREATE TABLE `rules` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`name` text NOT NULL,
	`priority` integer NOT NULL,
	`conditions` text NOT NULL,
	`actions` text NOT NULL,
	`stop` integer DEFAULT false NOT NULL,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*')),
	CONSTRAINT "valid_stop" CHECK("stop" is null or ("stop" in (0,1)))
);
--> statement-breakpoint
CREATE TABLE `securities` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`connection_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`name` text,
	`ticker` text,
	`currency` text,
	FOREIGN KEY (`connection_id`) REFERENCES `connections`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `security_provider` ON `securities` (`connection_id`,`provider_id`) WHERE deleted_at is null;--> statement-breakpoint
CREATE TABLE `link_sessions` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`connection_id` text,
	`product` text NOT NULL,
	`link_state` text NOT NULL,
	`expires_at` text NOT NULL,
	`institution_id` text,
	`accounts` text,
	FOREIGN KEY (`connection_id`) REFERENCES `connections`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*')),
	CONSTRAINT "valid_product" CHECK("product" is null or ("product" in ('transactions','investments'))),
	CONSTRAINT "valid_link_state" CHECK("link_state" is null or ("link_state" in ('open','exchanging','complete','expired','unresolved')))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `one_link` ON `link_sessions` ((1)) WHERE link_state in ('open','exchanging');--> statement-breakpoint
CREATE TABLE `settings` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`epoch` text DEFAULT (uuid7()) NOT NULL,
	`budgeting_off` integer DEFAULT false NOT NULL,
	`history_start_date` text,
	`key_confirmed` integer DEFAULT false NOT NULL,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*')),
	CONSTRAINT "valid_budgeting_off" CHECK("budgeting_off" is null or ("budgeting_off" in (0,1))),
	CONSTRAINT "valid_history_start_date" CHECK("history_start_date" is null or (length("history_start_date")=10 and date("history_start_date",'+0 days') is "history_start_date" and "history_start_date">='0001-01-01')),
	CONSTRAINT "valid_key_confirmed" CHECK("key_confirmed" is null or ("key_confirmed" in (0,1)))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `singleton` ON `settings` ((1));--> statement-breakpoint
CREATE TABLE `connection_slots` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`connection_id` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `connections`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `connection_slots_connection_id_unique` ON `connection_slots` (`connection_id`);--> statement-breakpoint
CREATE TABLE `transaction_splits` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`transaction_id` text NOT NULL,
	`category_id` text,
	`amount_cents` integer NOT NULL,
	`flagged` integer DEFAULT false NOT NULL,
	`excluded` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*')),
	CONSTRAINT "valid_amount_cents" CHECK("amount_cents" is null or (typeof("amount_cents")='integer' and abs("amount_cents")<=1000000000000)),
	CONSTRAINT "valid_flagged" CHECK("flagged" is null or ("flagged" in (0,1))),
	CONSTRAINT "valid_excluded" CHECK("excluded" is null or ("excluded" in (0,1)))
);
--> statement-breakpoint
CREATE INDEX `parent` ON `transaction_splits` (`transaction_id`);--> statement-breakpoint
CREATE INDEX `split_category` ON `transaction_splits` (`category_id`);--> statement-breakpoint
CREATE TABLE `ai_suggestions` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`transaction_id` text NOT NULL,
	`category_id` text,
	`decision` text DEFAULT 'suggested' NOT NULL,
	`reason` text,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*')),
	CONSTRAINT "valid_decision" CHECK("decision" is null or ("decision" in ('suggested','confirmed','dismissed')))
);
--> statement-breakpoint
CREATE TABLE `tags` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`name` text NOT NULL,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*'))
);
--> statement-breakpoint
CREATE TABLE `transaction_tags` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`transaction_id` text NOT NULL,
	`tag_id` text NOT NULL,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tagged` ON `transaction_tags` (`transaction_id`,`tag_id`) WHERE deleted_at is null;--> statement-breakpoint
CREATE TABLE `transactions` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`account_id` text NOT NULL,
	`date` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`merchant` text NOT NULL,
	`merchant_source` text DEFAULT 'provider' NOT NULL,
	`notes` text,
	`pending` integer DEFAULT false NOT NULL,
	`category_id` text,
	`category_source` text DEFAULT 'none' NOT NULL,
	`plaid_primary` text,
	`plaid_detailed` text,
	`user_type` text,
	`rule_type` text,
	`type` text,
	`excluded` integer DEFAULT false NOT NULL,
	`voided` integer DEFAULT false NOT NULL,
	`spread_months` integer DEFAULT 1 NOT NULL,
	`pending_transaction_id` text,
	`refund_of` text,
	`needs_review` integer DEFAULT false NOT NULL,
	`reviewed` integer DEFAULT false NOT NULL,
	`flags` text,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`pending_transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`refund_of`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*')),
	CONSTRAINT "valid_date" CHECK("date" is null or (length("date")=10 and date("date",'+0 days') is "date" and "date">='0001-01-01')),
	CONSTRAINT "valid_amount_cents" CHECK("amount_cents" is null or (typeof("amount_cents")='integer' and abs("amount_cents")<=1000000000000)),
	CONSTRAINT "valid_merchant_source" CHECK("merchant_source" is null or ("merchant_source" in ('user','rule','agent','provider','none'))),
	CONSTRAINT "valid_pending" CHECK("pending" is null or ("pending" in (0,1))),
	CONSTRAINT "valid_category_source" CHECK("category_source" is null or ("category_source" in ('user','rule','agent','provider','none'))),
	CONSTRAINT "valid_user_type" CHECK("user_type" is null or ("user_type" in ('regular','income','transfer'))),
	CONSTRAINT "valid_rule_type" CHECK("rule_type" is null or ("rule_type" in ('regular','income','transfer'))),
	CONSTRAINT "valid_type" CHECK("type" is null or ("type" in ('regular','income','transfer'))),
	CONSTRAINT "valid_excluded" CHECK("excluded" is null or ("excluded" in (0,1))),
	CONSTRAINT "valid_voided" CHECK("voided" is null or ("voided" in (0,1))),
	CONSTRAINT "valid_spread_months" CHECK("spread_months" is null or ("spread_months" in (1,3,6,12))),
	CONSTRAINT "valid_needs_review" CHECK("needs_review" is null or ("needs_review" in (0,1))),
	CONSTRAINT "valid_reviewed" CHECK("reviewed" is null or ("reviewed" in (0,1)))
);
--> statement-breakpoint
CREATE INDEX `by_date` ON `transactions` (`date`);--> statement-breakpoint
CREATE INDEX `by_account` ON `transactions` (`account_id`,`date`);--> statement-breakpoint
CREATE INDEX `by_category` ON `transactions` (`category_id`,`date`);--> statement-breakpoint
CREATE INDEX `by_merchant` ON `transactions` (`merchant`,`date`);--> statement-breakpoint
CREATE INDEX `review_queue` ON `transactions` (`needs_review`,`reviewed`,`date`);--> statement-breakpoint
CREATE INDEX `pending_link` ON `transactions` (`pending_transaction_id`);--> statement-breakpoint
CREATE TABLE `saved_views` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`name` text NOT NULL,
	`filters` text NOT NULL,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*'))
);
--> statement-breakpoint
CREATE TABLE `dashboard_widgets` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`dashboard_id` text NOT NULL,
	`position` integer NOT NULL,
	`config` text NOT NULL,
	FOREIGN KEY (`dashboard_id`) REFERENCES `dashboards`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "valid_id" CHECK("id" is null or (length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*'))
);
--> statement-breakpoint
CREATE TABLE `access_tokens` (
	`connection_id` text PRIMARY KEY NOT NULL,
	`ciphertext` text NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `connections`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE TABLE `exchange_intents` (
	`session_id` text PRIMARY KEY NOT NULL,
	`ciphertext` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `link_sessions`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE TABLE `key_check` (
	`digest` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `mcp_tokens` (
	`id` text PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
	`hash` text NOT NULL,
	`scope` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`last_used` text,
	`label` text,
	CONSTRAINT "valid_id" CHECK(length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*'),
	CONSTRAINT "valid_scope" CHECK(scope in ('read','suggest','write'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mcp_tokens_hash_unique` ON `mcp_tokens` (`hash`);
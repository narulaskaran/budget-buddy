ALTER TABLE `ai_suggestions` ADD `agent_id` text;--> statement-breakpoint
CREATE INDEX `suggestion_transaction` ON `ai_suggestions` (`transaction_id`);--> statement-breakpoint
ALTER TABLE `mcp_tokens` ADD `revoked_at` text;--> statement-breakpoint
-- A suggestion waiting for an answer puts its transaction in To Review.
CREATE TRIGGER typing_suggestion_insert AFTER INSERT ON ai_suggestions BEGIN
 INSERT INTO typing_queue SELECT id,account_id,merchant,date,amount_cents FROM transactions WHERE id=new.transaction_id;
END;
--> statement-breakpoint
CREATE TRIGGER typing_suggestion_update AFTER UPDATE OF decision,deleted_at ON ai_suggestions
WHEN old.decision IS NOT new.decision OR old.deleted_at IS NOT new.deleted_at BEGIN
 INSERT INTO typing_queue SELECT id,account_id,merchant,date,amount_cents FROM transactions WHERE id=new.transaction_id;
END;

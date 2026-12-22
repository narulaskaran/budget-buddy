-- Rules can be switched off, and a value remembers who set it, so that rules
-- never overwrite a choice and can take back only what they wrote.
ALTER TABLE rules ADD COLUMN enabled integer NOT NULL DEFAULT 1 CONSTRAINT valid_enabled CHECK(enabled IN (0,1));
ALTER TABLE rules ADD COLUMN off_reason text;
ALTER TABLE transactions ADD COLUMN notes_source text NOT NULL DEFAULT 'none' CONSTRAINT valid_notes_source CHECK(notes_source IN ('user','rule','agent','none'));
ALTER TABLE transactions ADD COLUMN excluded_source text NOT NULL DEFAULT 'none' CONSTRAINT valid_excluded_source CHECK(excluded_source IN ('user','rule','agent','none'));
ALTER TABLE transactions ADD COLUMN reviewed_source text NOT NULL DEFAULT 'none' CONSTRAINT valid_reviewed_source CHECK(reviewed_source IN ('user','rule','agent','none'));
ALTER TABLE transactions ADD COLUMN bank_merchant text;
ALTER TABLE transaction_tags ADD COLUMN tag_source text NOT NULL DEFAULT 'user' CONSTRAINT valid_tag_source CHECK(tag_source IN ('user','rule','agent','removed'));
-- Until now only a person took tags off, so those stay off.
UPDATE transaction_tags SET tag_source='removed' WHERE deleted_at IS NOT NULL;
CREATE INDEX tag_removed ON transaction_tags(transaction_id) WHERE tag_source='removed';

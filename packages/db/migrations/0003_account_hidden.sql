ALTER TABLE accounts ADD COLUMN hidden integer NOT NULL DEFAULT 0 CONSTRAINT valid_hidden CHECK(hidden in (0,1));

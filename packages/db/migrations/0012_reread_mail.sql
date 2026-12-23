-- Emails about pending payments used to be passed over. Reads the past once more;
-- payments already known are kept.
UPDATE `mailbox` SET `read_to` = NULL, `unsigned` = 0;

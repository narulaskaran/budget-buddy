-- An estimate of what is in Venmo was kept for a while. Nobody needs it.
UPDATE accounts SET balance_cents=NULL, as_of=NULL
 WHERE id='00000000-0000-7000-8000-000000000001';
UPDATE balance_snapshots SET deleted_at=datetime('now')
 WHERE account_id='00000000-0000-7000-8000-000000000001' AND deleted_at IS NULL;

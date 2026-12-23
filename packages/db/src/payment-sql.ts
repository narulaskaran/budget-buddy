/**
 * Whether an email says who a transaction `t` was paid to or by, and whether
 * all of it has a category: what the domain calls `payment`.
 */
export const PAYMENT = `CASE WHEN EXISTS(SELECT 1 FROM venmo_matches m
 WHERE m.transaction_id=t.id AND m.payment_id IS NOT NULL) THEN
 CASE WHEN CASE WHEN t.has_splits=0 THEN t.category_id IS NULL
  ELSE EXISTS(SELECT 1 FROM transaction_splits x WHERE x.transaction_id=t.id
   AND x.deleted_at IS NULL AND x.category_id IS NULL AND x.excluded=0) END
 THEN 'unfiled' ELSE 'filed' END END AS payment`;

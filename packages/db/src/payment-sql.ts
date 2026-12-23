/**
 * The account Venmo's emails fill. There is one, so its id is fixed, and a row
 * in it is known to be a payment without looking further.
 */
export const VENMO_ACCOUNT = "00000000-0000-7000-8000-000000000001";

/**
 * Bank line `t` is known to be money going into or out of Venmo. The list is read
 * once, as this is asked of every row there is.
 */
export const MOVED = `t.id IN (SELECT m.transaction_id FROM venmo_matches m
 WHERE m.payment_id IS NOT NULL)`;

/**
 * What the domain calls `payment` of a transaction `t`: whether it is a Venmo
 * payment, and all of it has a category, or the bank's side of one.
 */
export const PAYMENT = `CASE WHEN t.account_id='${VENMO_ACCOUNT}' THEN
 CASE WHEN t.excluded=0 AND CASE WHEN t.has_splits=0 THEN t.category_id IS NULL
  ELSE EXISTS(SELECT 1 FROM transaction_splits x WHERE x.transaction_id=t.id
   AND x.deleted_at IS NULL AND x.category_id IS NULL AND x.excluded=0) END
 THEN 'unfiled' ELSE 'filed' END
 WHEN ${MOVED} THEN 'moved' END AS payment`;

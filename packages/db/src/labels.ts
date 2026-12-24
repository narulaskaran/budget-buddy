// What the classifier learns from: the types and categories a person chose or
// confirmed, and the rows nobody has looked at yet.
import type { Example, Label, TransactionType } from "@budget-buddy/domain";
import { categoryTypes, fits } from "./category-types.ts";
import type { Db } from "./database.ts";
import { VISIBLE } from "./filters.ts";
import { MOVED, VENMO_ACCOUNT } from "./payment-sql.ts";
import { bankCategory, loadProviderCategories } from "./starter.ts";

export const TYPES = ["regular", "income", "transfer"] as const;

/**
 * Categories a seed may use: all but those for transfers. Offered those, a
 * decision model files payments to friends there.
 */
export function seedCategories(db: Db) {
  return db
    .prepare(
      `SELECT c.id, c.name, g.name groupName, g.type FROM categories c
 JOIN category_groups g ON g.id=c.group_id WHERE c.deleted_at IS NULL
 AND g.type<>'transfer'
 ORDER BY g.position, c.position, c.id`,
    )
    .all() as {
    id: string;
    name: string;
    groupName: string;
    type: TransactionType;
  }[];
}

type Facts = Omit<Example, "hint">;
/** A category, and the type of transaction it was chosen for. */
export type CategoryLabel = Label & { type: TransactionType };
export interface Labels {
  types: Label[];
  /** Each of its own type. Transfers need no category and teach none. */
  categories: CategoryLabel[];
  /** Neither a person nor a rule has settled these. */
  open: (Facts & {
    id: string;
    accountKind: string;
    /** A payment between people, whose merchant is a person's name. */
    paid: boolean;
    /** What it counts as now. A guess never changes that. */
    type: TransactionType | null;
    /** Where it is filed now. */
    categoryId: string | null;
    typeHint: TransactionType;
    categoryHint: string | null;
  })[];
}

type Row = Facts & {
  id: string;
  accountKind: string;
  paid: number;
  paidFor: string | null;
  userType: TransactionType | null;
  type: TransactionType | null;
  settled: number;
  categoryId: string | null;
  source: string;
  looked: number;
};

/** The type the bank's category points to, for a row nothing else settles. */
function typeHint(row: Row): TransactionType {
  if (row.paid) return "regular";
  if (/^TRANSFER_|CREDIT_CARD_PAYMENT$/.test(row.plaidPrimary ?? ""))
    return "transfer";
  return row.plaidPrimary === "INCOME" && row.amountCents > 0
    ? "income"
    : "regular";
}

/**
 * Oldest first. Rules come before the classifier, so what one filed is neither
 * a label nor open. A split has several categories and a refund takes its
 * purchase's, so they are left out too. A category of another type than the row's
 * teaches nothing, and neither does the type if the category was the choice.
 */
export function loadLabels(db: Db): Labels {
  const keys = loadProviderCategories(db);
  const kinds = categoryTypes(db);
  const rows = db
    .prepare(
      `SELECT t.id, coalesce(t.bank_merchant, t.merchant) merchant, t.description,
 t.bank_note bankNote, t.amount_cents amountCents, t.date,
 t.account_id accountId, a.kind accountKind, t.plaid_primary plaidPrimary,
 t.plaid_detailed plaidDetailed, t.user_type userType, t.type,
 t.type_reason IN ('card-payment','loan-inflow','transfer-pair') OR ${MOVED} settled,
 c.id categoryId, t.category_source source,
 t.reviewed=1 AND t.reviewed_source='user' looked,
 t.account_id='${VENMO_ACCOUNT}' paid,
 (SELECT p.found_category_id FROM venmo_payments p
  WHERE p.transaction_id=t.id) paidFor
 FROM transactions t JOIN accounts a ON a.id=t.account_id
 LEFT JOIN categories c ON c.id=t.category_id AND c.deleted_at IS NULL
 WHERE ${VISIBLE} AND t.pending=0 AND t.has_splits=0 AND t.inherits_category=0
 AND t.rule_type IS NULL AND t.category_source<>'rule'
 ORDER BY t.date, t.id`,
    )
    .all() as Row[];
  const labels: Labels = { types: [], categories: [], open: [] };
  for (const row of rows) {
    const facts: Facts = {
      merchant: row.merchant,
      description: row.description,
      bankNote: row.bankNote,
      amountCents: row.amountCents,
      date: row.date,
      accountId: row.accountId,
      plaidPrimary: row.plaidPrimary,
      plaidDetailed: row.plaidDetailed,
    };
    const asType = typeHint(row),
      asCategory = bankCategory(keys, row);
    const chose = row.source === "user" && row.categoryId !== null;
    const type = row.userType ?? (chose || row.looked ? row.type : null);
    const agrees = fits(kinds, row.categoryId, type);
    if (type && chose && !agrees && !row.userType) continue;
    if (type) {
      labels.types.push({ ...facts, hint: asType, answer: type });
      if (
        type !== "transfer" &&
        row.categoryId &&
        agrees &&
        (chose || row.looked)
      )
        labels.categories.push({
          ...facts,
          hint: asCategory,
          answer: row.categoryId,
          type,
        });
    } else if (!row.settled)
      labels.open.push({
        ...facts,
        id: row.id,
        accountKind: row.accountKind,
        paid: Boolean(row.paid),
        type: row.type,
        categoryId: row.categoryId,
        typeHint: asType,
        categoryHint: asCategory,
      });
  }
  return labels;
}

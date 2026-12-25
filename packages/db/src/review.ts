// Review queue: why a row is waiting, likely categories from this owner's
// history, and answers to "own account or spending?" that can be remembered.
import { SHOWN } from "./filters.ts";
import { PAYMENT } from "./payment-sql.ts";
import { randomUUIDv7 } from "node:crypto";
import type { RuleActions, RuleConditions } from "@budget-buddy/domain";
import { edit, type Actor } from "./audit.ts";
import { decodeCursor, takePage } from "./cursor.ts";
import type { Db } from "./database.ts";
import { suggestionsFor, type Suggestion } from "./suggestions.ts";
import { categoryTypes, fits, misfit } from "./category-types.ts";
import { checkDefinition, nextPriority, RuleError } from "./rules.ts";
import { bankDetails, refit, TransactionError } from "./transactions.ts";

export type Guessed = {
  type: "regular" | "income" | "transfer";
  typeConfidence: number;
  /** Of that type. Null for a transfer, which needs none. */
  categoryId: string | null;
  categoryConfidence: number;
};

export type ReviewItem = {
  id: string;
  date: string;
  amountCents: number;
  merchant: string;
  description: string;
  /** Who else the bank names, besides the merchant shown. */
  parties: string[];
  accountId: string;
  categoryId: string | null;
  type: string | null;
  typeReason: string | null;
  pending: boolean;
  why: string[];
  likelyCategories: { id: string; name: string; count: number }[];
  question: "own-account-or-spending" | null;
  /** What an agent would file it under. Counts for nothing until accepted. */
  suggestion: Suggestion | null;
  /** What the classifier makes of it, until a person says. */
  guess: Guessed | null;
};

/** The rows of `transactions t` that are waiting in To Review. */
const WAITING = `${SHOWN} AND t.needs_review=1 AND t.reviewed=0`;

const SELECT_WAITING = `SELECT t.id, t.date, t.amount_cents AS amountCents, t.merchant, t.description,
 t.account_id AS accountId, t.category_id AS categoryId, t.type,
 t.type_reason AS typeReason, t.pending, t.needs_review AS needsReview,
 (SELECT p.payload FROM transaction_provider_links l
  JOIN provider_transactions p ON p.id=l.provider_transaction_id
  WHERE l.transaction_id=t.id AND l.deleted_at IS NULL AND p.deleted_at IS NULL
  ORDER BY l.rowid DESC LIMIT 1) AS payload
 FROM transactions t WHERE ${WAITING}`;

export function reviewCount(db: Db): number {
  return Number(
    db
      .prepare(`SELECT count(*) FROM transactions t WHERE ${WAITING}`)
      .pluck()
      .get(),
  );
}

export function listReview(db: Db, page: { cursor?: string; limit: number }) {
  const cursor = decodeCursor(page.cursor, "string");
  const after = cursor
    ? {
        sql: " AND t.date <= ? AND (t.date < ? OR t.id > ?)",
        params: [cursor.key, cursor.key, cursor.id] as (string | number)[],
      }
    : { sql: "", params: [] as (string | number)[] };
  const rows = db
    .prepare(
      SELECT_WAITING + after.sql + " ORDER BY t.date DESC, t.id ASC LIMIT ?",
    )
    .all(...after.params, page.limit + 1) as Record<string, unknown>[];
  const items = reviewItems(db, rows);
  return takePage(items, page.limit, (row) => row.date);
}

/**
 * The first few waiting. Own-account questions and guesses of another type change
 * the month's figure, so they lead, and then what the classifier is least sure of.
 */
export function questionsFirst(db: Db, limit: number): ReviewItem[] {
  const rows = db
    .prepare(
      `${SELECT_WAITING}
 ORDER BY (coalesce(t.type_reason,'')='unpaired-transfer' OR EXISTS(SELECT 1
  FROM guesses g WHERE g.transaction_id=t.id AND g.type<>t.type)) DESC,
 (SELECT round(min(g.type_confidence, CASE WHEN g.category_id IS NULL
   THEN 1 ELSE g.category_confidence END), 1) FROM guesses g
  WHERE g.transaction_id=t.id), t.date DESC, t.id LIMIT ?`,
    )
    .all(limit) as Record<string, unknown>[];
  return reviewItems(db, rows);
}

/** What each answer makes a transaction count as. */
const answerTypes = {
  "own-account": "transfer",
  spending: "regular",
  income: "income",
  exclude: null,
} as const;

export function answerReview(
  db: Db,
  id: string,
  answer: {
    choice: "own-account" | "spending" | "income" | "exclude";
    remember?: boolean;
    categoryId?: string | null;
  },
  actor: Actor = { actor: "user" },
) {
  const row = db
    .prepare(
      `SELECT t.id, t.merchant, t.account_id AS accountId, t.amount_cents AS amountCents,
 t.type, t.type_reason AS typeReason, t.needs_review AS needsReview
 FROM transactions t WHERE t.id=? AND t.deleted_at IS NULL AND t.voided=0
 AND NOT (t.pending=1 AND EXISTS(
  SELECT 1 FROM transactions p WHERE p.pending_transaction_id=t.id
  AND p.deleted_at IS NULL AND p.voided=0 AND p.pending=0))`,
    )
    .get(id) as
    | {
        id: string;
        merchant: string;
        accountId: string;
        amountCents: number;
        type: string | null;
        typeReason: string | null;
        needsReview: number;
      }
    | undefined;
  if (!row) throw new TransactionError(404, "That transaction does not exist.");
  const changes: Parameters<typeof edit>[2] = [
    { entity: "transactions", rowId: id, field: "reviewed", value: 1 },
  ];
  const type = answerTypes[answer.choice];
  if (type)
    changes.push({
      entity: "transactions",
      rowId: id,
      field: "user_type",
      value: type,
    });
  else if (answer.choice === "exclude")
    changes.push({
      entity: "transactions",
      rowId: id,
      field: "excluded",
      value: 1,
    });
  else
    throw new TransactionError(
      400,
      "Choose own account, spending, income or exclude.",
      "choice",
    );

  // A category that the answer leaves out of place goes with it.
  if (type)
    changes.push(
      ...refit(db, id, type).filter(
        (change) => !(answer.categoryId && "field" in change),
      ),
    );
  if (answer.categoryId) {
    const category = db
      .prepare("SELECT id FROM categories WHERE id=? AND deleted_at IS NULL")
      .get(answer.categoryId);
    if (!category)
      throw new TransactionError(
        400,
        "That category does not exist.",
        "categoryId",
      );
    const types = categoryTypes(db);
    if (!fits(types, answer.categoryId, type ?? row.type))
      throw new TransactionError(
        400,
        misfit(types, answer.categoryId),
        "categoryId",
      );
    changes.push(
      {
        entity: "transactions",
        rowId: id,
        field: "category_id",
        value: answer.categoryId,
      },
      {
        entity: "transactions",
        rowId: id,
        field: "category_source",
        value: "user",
      },
    );
  }

  let ruleId: string | undefined;
  if (answer.remember) {
    if (!type)
      throw new TransactionError(
        400,
        "Remember own account, spending or income, not exclude.",
        "remember",
      );
    const direction = row.amountCents < 0 ? "out" : "in";
    const categoryName = answer.categoryId
      ? (db
          .prepare("SELECT name FROM categories WHERE id=?")
          .pluck()
          .get(answer.categoryId) as string | undefined)
      : undefined;
    const words = {
      transfer: "own account",
      regular: "spending",
      income: "income",
    };
    const name = `Treat ${row.merchant} money ${direction} on this account as ${words[type]}${
      categoryName ? ` in ${categoryName}` : ""
    }`;
    const conditions: RuleConditions = {
      all: [
        { field: "merchant", op: "eq", value: row.merchant },
        { field: "account", op: "eq", value: row.accountId },
        { field: "direction", op: "eq", value: direction },
      ],
    };
    const actions: RuleActions = {
      type,
      ...(answer.categoryId && { categoryId: answer.categoryId }),
    };
    try {
      checkDefinition(db, conditions, actions);
    } catch (error) {
      if (!(error instanceof RuleError)) throw error;
      throw new TransactionError(
        400,
        "A rule can’t be made for that name.",
        "remember",
      );
    }
    // Said again of another row, it is already the last word.
    const latest = db
      .prepare(
        `SELECT id, actions FROM rules WHERE conditions=? AND enabled=1
 AND deleted_at IS NULL ORDER BY priority DESC, id DESC LIMIT 1`,
      )
      .get(JSON.stringify(conditions)) as
      { id: string; actions: string } | undefined;
    if (latest?.actions === JSON.stringify(actions)) ruleId = latest.id;
    else {
      ruleId = randomUUIDv7();
      changes.push({
        entity: "rules",
        rowId: ruleId,
        create: {
          name,
          priority: nextPriority(db),
          conditions: JSON.stringify(conditions),
          actions: JSON.stringify(actions),
          stop: 0,
        },
      });
    }
  }

  const batch = edit(db, actor, changes);
  return { id, batch, ruleId: ruleId ?? null };
}

function reviewItems(db: Db, rows: Record<string, unknown>[]): ReviewItem[] {
  const suggestions = suggestionsFor(
    db,
    rows.map((row) => String(row.id)),
  );
  const guesses = new Map(
    (
      db
        .prepare(
          `SELECT g.transaction_id id, g.type, g.type_confidence typeConfidence,
 c.id categoryId, g.category_confidence categoryConfidence
 FROM guesses g LEFT JOIN categories c ON c.id=g.category_id AND c.deleted_at IS NULL
 WHERE g.transaction_id IN (SELECT value FROM json_each(?))`,
        )
        .all(JSON.stringify(rows.map((row) => row.id))) as (Guessed & {
        id: string;
      })[]
    ).map(({ id, ...guess }) => [id, guess]),
  );
  return rows.map((row) =>
    reviewItem(
      db,
      row,
      suggestions.get(String(row.id)) ?? null,
      guesses.get(String(row.id)) ?? null,
    ),
  );
}

function reviewItem(
  db: Db,
  row: Record<string, unknown>,
  suggestion: Suggestion | null,
  guess: Guessed | null,
): ReviewItem {
  const why = reasons(db, row);
  const unanswered =
    row.typeReason === "unpaired-transfer" ||
    (guess?.type === "transfer" && row.type !== "transfer");
  return {
    id: String(row.id),
    date: String(row.date),
    amountCents: Number(row.amountCents),
    merchant: String(row.merchant),
    description: String(row.description),
    parties: row.payload
      ? (bankDetails(String(row.payload), String(row.merchant))?.parties ?? [])
      : [],
    accountId: String(row.accountId),
    categoryId: (row.categoryId as string | null) ?? null,
    type: (row.type as string | null) ?? null,
    typeReason: (row.typeReason as string | null) ?? null,
    pending: Boolean(row.pending),
    why,
    likelyCategories: likely(db, row),
    question: unanswered ? "own-account-or-spending" : null,
    suggestion,
    guess,
  };
}

/** All that is asked is whether its category is right. */
export const PLAIN_REASON = "This transaction needs a look.";

function reasons(db: Db, row: Record<string, unknown>): string[] {
  const why: string[] = [];
  if (row.typeReason === "unpaired-transfer")
    why.push(
      "This looks like a transfer. Is it your own account, or spending?",
    );
  const payment = db
    .prepare(`SELECT ${PAYMENT} FROM transactions t WHERE t.id=?`)
    .pluck()
    .get(String(row.id));
  if (payment === "unfiled")
    why.push("Its Venmo note doesn’t say what it was for. Choose a category.");
  if (!payment && row.typeReason === "default" && Number(row.amountCents) > 0)
    why.push("This money in is not marked as income, so it lowers spending.");
  if (row.typeReason === "refund")
    why.push("This refund is for a split purchase. Choose a category.");
  const flagged = db
    .prepare(
      `SELECT 1 FROM transaction_splits WHERE transaction_id=? AND deleted_at IS NULL AND flagged=1`,
    )
    .get(String(row.id));
  if (flagged) why.push("A split no longer matches the bank amount.");
  if (!why.length) why.push(PLAIN_REASON);
  return why;
}

/** For an own-account question they go with the other answer, spending. */
function likely(db: Db, row: Record<string, unknown>) {
  const type = row.type === "income" ? "income" : "regular";
  return db
    .prepare(
      `SELECT c.id, c.name, count(*) AS count
 FROM transactions t JOIN categories c ON c.id=t.category_id
 JOIN category_groups g ON g.id=c.group_id AND g.type=?
 WHERE t.deleted_at IS NULL AND t.merchant=? AND t.id<>? AND t.category_id IS NOT NULL
 AND c.deleted_at IS NULL
 GROUP BY c.id, c.name
 ORDER BY count(*) DESC, c.name, c.id
 LIMIT 5`,
    )
    .all(type, String(row.merchant), String(row.id)) as {
    id: string;
    name: string;
    count: number;
  }[];
}

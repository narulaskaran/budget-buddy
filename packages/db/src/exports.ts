// Everything a person may want to take elsewhere: transactions as CSV, one row
// for each ledger line, and the whole household as JSON. docs/exports.md
// describes both; what is written there must stay true.
import { Worker } from "node:worker_threads";
import {
  csvLine,
  csvText,
  CSV_START,
  decimal,
  type DateRange,
} from "@budget-buddy/domain";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import { getTableColumns, getTableName } from "drizzle-orm";
import type { Db } from "./database.ts";
import { SHOWN, VISIBLE, filterSql, type Filter } from "./filters.ts";
import * as s from "./schema.ts";

/** Sent on once this much text is waiting. */
const CHUNK = 64 * 1024;

function* chunked(parts: Iterable<string>) {
  let text = "";
  for (const part of parts) {
    text += part;
    if (text.length < CHUNK) continue;
    yield text;
    text = "";
  }
  if (text) yield text;
}

// ---- Transactions as CSV

interface Line {
  transactionId: string;
  splitId: string | null;
  date: string;
  budgetDate: string;
  amountCents: number;
  currency: string;
  merchant: string;
  description: string;
  account: string | null;
  category: string | null;
  categoryGroup: string | null;
  type: string | null;
  countsAsSpending: number;
  excluded: number;
  pending: number;
  needsReview: number;
  tags: string | null;
  notes: string | null;
}

const yes = (flag: number) => (flag ? "yes" : "no");
/** New columns go last: people build on the ones there are. */
const COLUMNS: Record<string, (line: Line) => string> = {
  date: (l) => l.date,
  budget_date: (l) => l.budgetDate,
  amount: (l) => decimal(l.amountCents),
  currency: (l) => csvText(l.currency),
  merchant: (l) => csvText(l.merchant),
  description: (l) => csvText(l.description),
  account: (l) => csvText(l.account ?? ""),
  category: (l) => csvText(l.category ?? ""),
  category_group: (l) => csvText(l.categoryGroup ?? ""),
  type: (l) => l.type ?? "",
  counts_as_spending: (l) => yes(l.countsAsSpending),
  excluded: (l) => yes(l.excluded),
  pending: (l) => yes(l.pending),
  needs_review: (l) => yes(l.needsReview),
  tags: (l) => csvText(l.tags ?? ""),
  notes: (l) => csvText(l.notes ?? ""),
  transaction_id: (l) => l.transactionId,
  split_id: (l) => l.splitId ?? "",
};
export const CSV_COLUMNS = Object.keys(COLUMNS);

function* csvParts(db: Db, filter: Filter) {
  const where = filterSql(filter);
  const lines = db
    .prepare(
      `SELECT l.transaction_id transactionId, l.split_id splitId,
 l.cash_date date, l.budget_date budgetDate, l.amount_cents amountCents,
 a.currency, l.merchant, t.description, coalesce(a.user_name,a.name) account,
 c.name category, g.name categoryGroup, l.type,
 l.counts_as_spending countsAsSpending, l.excluded, l.pending,
 (t.needs_review=1 AND t.reviewed=0) needsReview,
 (SELECT group_concat(name,'; ') FROM (SELECT n.name FROM transaction_tags x
  JOIN tags n ON n.id=x.tag_id WHERE x.transaction_id=t.id
  AND x.deleted_at IS NULL AND x.tag_source<>'removed' AND n.deleted_at IS NULL
  ORDER BY n.name)) tags,
  coalesce(nullif(t.notes,''), t.bank_note) notes
 FROM v_ledger_lines l
 JOIN transactions t ON t.id=l.transaction_id
 JOIN accounts a ON a.id=l.account_id
 LEFT JOIN categories c ON c.id=l.category_id
 LEFT JOIN category_groups g ON g.id=c.group_id
 WHERE ${where.sql}
 ORDER BY l.cash_date DESC, l.transaction_id, l.budget_date, l.split_id`,
    )
    .iterate(...where.params) as IterableIterator<Line>;
  yield CSV_START + csvLine(CSV_COLUMNS);
  const read = Object.values(COLUMNS);
  for (const line of lines) yield csvLine(read.map((column) => column(line)));
}

export const transactionsCsv = (db: Db, filter: Filter) =>
  chunked(csvParts(db, filter));

/** The dates a file covers: those asked for, else those there are. */
export function exportedRange(
  db: Db,
  filter: Filter,
  today: string,
): DateRange {
  const { first, last } = db
    .prepare(
      `SELECT min(t.date) first, max(t.date) last FROM transactions t WHERE ${SHOWN}`,
    )
    .get() as { first: string | null; last: string | null };
  const from = filter.from ?? first ?? today;
  const to = filter.to ?? last ?? today;
  return from <= to ? { from, to } : { from: from, to: from };
}

// ---- Everything as JSON

export const JSON_VERSION = 1;

/**
 * Bank transactions that stand; one that was replaced or withdrawn does not.
 * Those before the start date are only hidden, so they are here too.
 */
const KEPT = `IN (SELECT t.id FROM transactions t WHERE ${VISIBLE})`;

type Columns<T extends SQLiteTable> = (keyof T["_"]["columns"] & string)[];
interface Part {
  name: string;
  table: SQLiteTable;
  columns: string[];
  where?: string;
}
const part = <T extends SQLiteTable>(
  name: string,
  table: T,
  columns: Columns<T>,
  where?: string,
): Part => ({ name, table, columns, where });

/**
 * Column by column, so that one added later is left out until someone has
 * thought about it. No key, token, provider id or raw bank record is here.
 */
export const PARTS: Part[] = [
  part("settings", s.settings, [
    "budgetingOff",
    "averageMonths",
    "historyStartDate",
    "startDate",
  ]),
  part("banks", s.connections, ["id", "name", "state"]),
  part("accounts", s.accounts, [
    "id",
    "connectionId",
    "kind",
    "name",
    "userName",
    "mask",
    "currency",
    "balanceCents",
    "availableBalanceCents",
    "creditLimitCents",
    "asOf",
    "hidden",
    "closedDate",
  ]),
  part("balances", s.balances, [
    "accountId",
    "date",
    "balanceCents",
    "estimated",
  ]),
  part("categoryGroups", s.groups, [
    "id",
    "name",
    "emoji",
    "colour",
    "position",
    "excluded",
    "type",
  ]),
  part("categories", s.categories, [
    "id",
    "groupId",
    "name",
    "emoji",
    "colour",
    "position",
    "excluded",
    "rolloverStartMonth",
  ]),
  part("budgets", s.baselines, ["categoryId", "fromMonth", "amountCents"]),
  part("budgetChanges", s.overrides, ["categoryId", "month", "amountCents"]),
  part("tags", s.tags, ["id", "name"]),
  part(
    "transactions",
    s.transactions,
    [
      "id",
      "accountId",
      "date",
      "amountCents",
      "merchant",
      "bankMerchant",
      "description",
      "notes",
      "bankNote",
      "categoryId",
      "categorySource",
      "plaidPrimary",
      "plaidDetailed",
      "type",
      "userType",
      "typeReason",
      "refundOf",
      "excluded",
      "spreadMonths",
      "pending",
      "needsReview",
      "reviewed",
    ],
    `id ${KEPT}`,
  ),
  part(
    "splits",
    s.splits,
    ["id", "transactionId", "categoryId", "amountCents", "excluded", "date"],
    `transaction_id ${KEPT}`,
  ),
  part(
    "transactionTags",
    s.transactionTags,
    ["transactionId", "tagId"],
    `tag_source<>'removed' AND transaction_id ${KEPT}`,
  ),
  part(
    "transferPairs",
    s.pairs,
    ["outId", "inId"],
    `out_id ${KEPT} AND in_id ${KEPT}`,
  ),
  part("recurring", s.recurrings, [
    "id",
    "name",
    "merchant",
    "interval",
    "amountCents",
    "amountVaries",
    "categoryId",
    "decision",
    "anchorDate",
    "nextDate",
  ]),
  part("recurringDates", s.occurrences, [
    "recurringId",
    "dueDate",
    "amountCents",
    "status",
    "matchedTransactionId",
  ]),
  part("scheduledCharges", s.scheduledCharges, [
    "id",
    "merchant",
    "amountCents",
    "dueDate",
    "accountId",
    "categoryId",
    "recurringId",
    "note",
    "status",
    "matchedTransactionId",
  ]),
  part("rules", s.rules, [
    "id",
    "name",
    "priority",
    "conditions",
    "actions",
    "stop",
    "enabled",
  ]),
  part("securities", s.securities, [
    "id",
    "name",
    "ticker",
    "currency",
    "cashEquivalent",
  ]),
  part("holdings", s.holdings, [
    "accountId",
    "date",
    "securityId",
    "quantity",
    "priceCents",
    "valueCents",
    "costBasisCents",
  ]),
  part("investmentTransactions", s.investments, [
    "id",
    "accountId",
    "date",
    "securityId",
    "quantity",
    "priceCents",
    "amountCents",
    "feesCents",
    "action",
    "subtype",
    "name",
  ]),
  part("views", s.views, ["id", "name", "config"]),
  part("dashboards", s.dashboards, ["id", "name"]),
  part("dashboardWidgets", s.widgets, ["dashboardId", "position", "config"]),
];

/** Kept as JSON in the database, so written as JSON and not as quoted text. */
const NESTED = new Set(["conditions", "actions", "config"]);

function* jsonParts(db: Db, exportedAt: string) {
  yield `{\n"format":"budget-buddy",\n"version":${JSON_VERSION},\n"exportedAt":${JSON.stringify(exportedAt)}`;
  for (const { name, table, columns, where } of PARTS) {
    const all = getTableColumns(table);
    const rows = db
      .prepare(
        `SELECT ${columns.map((key) => `"${all[key]!.name}"`).join(",")}
 FROM "${getTableName(table)}" WHERE deleted_at IS NULL${where ? ` AND ${where}` : ""}
 ORDER BY id`,
      )
      .raw()
      .iterate() as IterableIterator<unknown[]>;
    yield `,\n"${name}":[`;
    let between = "\n";
    for (const row of rows) {
      const entry: Record<string, unknown> = {};
      columns.forEach((key, i) => {
        const value = row[i];
        entry[key] =
          value === null
            ? null
            : all[key]!.dataType === "boolean"
              ? value === 1
              : NESTED.has(key)
                ? JSON.parse(value as string)
                : value;
      });
      yield between + JSON.stringify(entry);
      between = ",\n";
    }
    yield "\n]";
  }
  yield "\n}\n";
}

export const everythingJson = (db: Db, exportedAt: string) =>
  chunked(jsonParts(db, exportedAt));

// ---- Away from the request thread

export type ExportRequest = { file: string } & (
  { kind: "csv"; filter: Filter } | { kind: "json"; exportedAt: string }
);
export type ExportMessage = { text: string } | { done: true };

/** A download left hanging this long is given up: it holds the database's log. */
const STALLED = 120_000;

/**
 * The file as it is written. A worker reads it, in one read transaction, so
 * that nothing else waits and what changes meanwhile is not half in it. It
 * writes the next piece only once this one has been taken.
 */
export function exportStream(
  request: ExportRequest,
  stalled = STALLED,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let worker: Worker;
  let timer: ReturnType<typeof setTimeout>;
  let over = false;
  const stop = () => {
    over = true;
    clearTimeout(timer);
    void worker.terminate();
  };
  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        worker = new Worker(new URL("./export-worker.ts", import.meta.url), {
          // Not the parent's flags: some, such as --input-type, stop a file worker.
          execArgv: [],
          workerData: request,
        });
        const fail = (error: Error) => {
          if (over) return;
          stop();
          controller.error(error);
        };
        worker.on("message", (message: ExportMessage) => {
          if (over) return;
          if ("done" in message) {
            stop();
            return controller.close();
          }
          controller.enqueue(encoder.encode(message.text));
          timer = setTimeout(
            () => fail(Error("The download stopped being read.")),
            stalled,
          );
        });
        worker.on("error", fail);
        worker.on("exit", () => fail(Error("The export stopped early.")));
      },
      pull() {
        clearTimeout(timer);
        worker.postMessage("next");
      },
      cancel: stop,
    },
    { highWaterMark: 1 },
  );
}

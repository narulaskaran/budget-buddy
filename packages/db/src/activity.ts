// The activity feed: who changed what, in words, newest first. It reads the
// audit log and nothing else, so whatever can be undone is also listed.
import type { Skip } from "./audit.ts";
import { decodeCursor, takePage } from "./cursor.ts";
import type { Db } from "./database.ts";

export type ActivityLine = {
  /** Set when it is about one transaction, so that it can be opened. */
  transactionId: string | null;
  /** "Corner Cafe, Mar 4, $4.50", or the name of a rule or category. */
  subject: string;
  /** "Category", "Added", "Tag". */
  what: string;
  before: string | null;
  after: string | null;
};
export type Activity = {
  /** The batch: what Undo takes. */
  id: string;
  /** ISO 8601. */
  at: string;
  actor: "user" | "agent";
  agent: { id: string; name: string } | null;
  /** "Categorised 12 transactions". */
  title: string;
  /** How many things it changed. */
  count: number;
  /** The first few. */
  lines: ActivityLine[];
  /** It took another change back. */
  undo: boolean;
  /** It has been taken back since. */
  undone: boolean;
};

const FIRST_LINES = 5;
export const MOST_LINES = 500;

const HIDDEN = [
  // Who set a value is logged beside it, for Undo.
  "category_source",
  "merchant_source",
  "notes_source",
  "excluded_source",
  "reviewed_source",
  "tag_source",
];
/** Follows from another change in the same batch. */
const HIDDEN_ENTITIES = [
  "transaction_provider_links",
  "category_provider_keys",
  "group_provider_keys",
];
const list = (values: string[]) => values.map((v) => `'${v}'`).join();
/** News, for a reader: a value that moved, and a new row once and not by field. */
const SHOWN = `a.before IS NOT a.after AND a.field NOT IN (${list(HIDDEN)})
 AND a.entity NOT IN (${list(HIDDEN_ENTITIES)})
 AND NOT (a.entity='ai_suggestions' AND a.field<>'$created')
 AND (a.field='$created' OR NOT EXISTS(SELECT 1 FROM audit_log c
  WHERE c.entity=a.entity AND c.row_id=a.row_id AND c.field='$created'
  AND c.batch_id=a.batch_id))`;

const NOUNS: Record<string, [one: string, many: string]> = {
  transactions: ["transaction", "transactions"],
  rules: ["rule", "rules"],
  tags: ["tag", "tags"],
  categories: ["category", "categories"],
  category_groups: ["category group", "category groups"],
  accounts: ["account", "accounts"],
  balance_snapshots: ["balance", "balances"],
  budget_baselines: ["budget", "budgets"],
  budget_overrides: ["budget", "budgets"],
  recurrings: ["bill", "bills"],
  recurring_occurrences: ["bill payment", "bill payments"],
  scheduled_charges: ["scheduled charge", "scheduled charges"],
  saved_views: ["view", "views"],
  dashboards: ["dashboard", "dashboards"],
  dashboard_widgets: ["view on a dashboard", "views on a dashboard"],
};
const TRANSACTIONS = NOUNS.transactions!;
const some = (n: number, [one, many]: [string, string]) =>
  n === 1 ? `a ${one}`.replace(/^a (?=[aeiou])/, "an ") : `${n} ${many}`;

/** What a set of changes to one field did. `off` is clearing or undoing it. */
function phrase(entity: string, field: string, off: boolean, n: number) {
  const rows = some(n, TRANSACTIONS);
  if (entity === "transactions")
    switch (field) {
      case "category_id":
        return off ? `Uncategorized ${rows}` : `Categorised ${rows}`;
      case "merchant":
        return `Renamed ${rows}`;
      case "notes":
        return off ? `Took the note off ${rows}` : `Wrote a note on ${rows}`;
      case "reviewed":
        return off ? `Put ${rows} back to review` : `Reviewed ${rows}`;
      case "excluded":
        return off ? `Counted ${rows}` : `Left out ${rows}`;
      case "user_type":
        return `Set the type of ${rows}`;
      case "spread_months":
        return `Spread ${rows}`;
      case "$splits":
        return `Split ${rows}`;
      default:
        return `Changed ${rows}`;
    }
  if (entity === "transaction_tags")
    return field === "$created" || off ? `Tagged ${rows}` : `Untagged ${rows}`;
  if (entity === "transfer_pairs") {
    const pairs = some(n, ["transfer", "transfers"]);
    return field === "$created" || off
      ? `Linked ${pairs}`
      : `Unlinked ${pairs}`;
  }
  if (entity === "ai_suggestions")
    return `Suggested ${n === 1 ? "a category" : "categories"} for ${rows}`;
  const things = some(n, NOUNS[entity] ?? ["setting", "settings"]);
  if (field === "$created") return `Added ${things}`;
  if (field === "deleted_at")
    return off ? `Brought back ${things}` : `Removed ${things}`;
  return `Changed ${things}`;
}

type Group = { entity: string; field: string; off: number; n: number };
const joined = (phrases: string[]) => {
  const [first, second, ...rest] = [...new Set(phrases)];
  if (!first) return "Changed something";
  const small = (text: string) => text[0]!.toLowerCase() + text.slice(1);
  return rest.length
    ? `${first}, ${small(second!)} and more`
    : second
      ? `${first} and ${small(second)}`
      : first;
};

/** "Added a rule" comes before the transactions that the rule changed. */
const rank = ({ entity }: Group) =>
  entity === "tags"
    ? 2
    : entity.startsWith("transaction") || entity === "dashboard_widgets"
      ? 1
      : 0;

function titleOf(db: Db, id: string) {
  const groups = db
    .prepare(
      `SELECT a.entity, a.field, CASE
  WHEN a.field IN ('deleted_at','category_id','notes') THEN a.after='null'
  WHEN a.field IN ('reviewed','excluded') THEN a.after='0' ELSE 0 END off,
 count(DISTINCT a.row_id) n, min(a.rowid) at
 FROM audit_log a WHERE a.batch_id=? AND ${SHOWN}
 GROUP BY 1,2,3 ORDER BY at`,
    )
    .all(id) as Group[];
  // Several fields of one rule are one changed rule.
  const phrases = groups
    .toSorted((a, b) => rank(a) - rank(b))
    .map((g) => phrase(g.entity, g.field, g.off === 1, g.n));
  return {
    title: joined(phrases),
    count: groups.reduce((n, g) => n + g.n, 0),
  };
}

// Lines.

const TYPES: Record<string, string> = {
  regular: "Spending",
  income: "Income",
  transfer: "Transfer",
};
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const dayOf = (date: string) =>
  `${MONTHS[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8, 10))}`;
const money = (cents: number, currency: string | null = "USD") =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency ?? "USD",
  }).format(cents / 100);
const clipped = (text: string) =>
  text.length > 120 ? text.slice(0, 120) + "…" : text;

/** Reads names as they are now. What is gone keeps the name it had. */
class Words {
  private db: Db;
  private statements = new Map<string, ReturnType<Db["prepare"]>>();
  constructor(db: Db) {
    this.db = db;
  }
  private get<T>(sql: string, id: unknown) {
    let statement = this.statements.get(sql);
    if (!statement)
      this.statements.set(sql, (statement = this.db.prepare(sql)));
    return statement.get((id ?? null) as string) as T | undefined;
  }
  name(table: string, id: unknown) {
    const column =
      table === "accounts" ? "coalesce(user_name,name,'Account')" : "name";
    return this.get<{ name: string }>(
      `SELECT ${column} name FROM "${table}" WHERE id=?`,
      id,
    )?.name;
  }
  transaction(id: string) {
    const row = this.get<{
      merchant: string;
      date: string;
      cents: number;
      currency: string | null;
    }>(
      `SELECT t.merchant, t.date, t.amount_cents cents, a.currency
 FROM transactions t JOIN accounts a ON a.id=t.account_id WHERE t.id=?`,
      id,
    );
    return row
      ? `${clipped(row.merchant)}, ${dayOf(row.date)}, ${money(Math.abs(row.cents), row.currency)}`
      : "A transaction";
  }
  private row(entity: string, id: string) {
    return this.get<Record<string, string | null>>(
      `SELECT * FROM "${entity}" WHERE id=?`,
      id,
    );
  }

  /** What a changed row is about. */
  about(entity: string, rowId: string) {
    const of = (transactionId: string | null | undefined, extra?: string) => ({
      transactionId: transactionId ?? null,
      subject: transactionId
        ? this.transaction(transactionId)
        : "A transaction",
      extra,
    });
    if (entity === "transactions") return of(rowId);
    const row = this.row(entity, rowId);
    switch (entity) {
      case "transaction_tags":
        return of(row?.transaction_id, this.name("tags", row?.tag_id));
      case "ai_suggestions":
        return of(
          row?.transaction_id,
          this.name("categories", row?.category_id),
        );
      case "transfer_pairs":
        return of(row?.out_id);
    }
    const named = (subject: string | undefined) => ({
      transactionId: null,
      subject: subject ?? "Something removed",
      extra: undefined,
    });
    switch (entity) {
      case "budget_baselines":
      case "budget_overrides":
        return named(this.name("categories", row?.category_id));
      case "balance_snapshots":
        return named(this.name("accounts", row?.account_id));
      case "recurring_occurrences":
        return named(this.name("recurrings", row?.recurring_id));
      case "scheduled_charges":
        return named(row?.merchant ?? undefined);
      case "dashboard_widgets":
        return named(
          this.name(
            "saved_views",
            (JSON.parse(row?.config ?? "{}") as { viewId?: string }).viewId,
          ),
        );
      case "accounts":
        return named(this.name("accounts", rowId));
      case "settings":
        return named("Settings");
    }
    return named(row?.name ?? undefined);
  }

  line(entity: string, rowId: string, field: string, from: string, to: string) {
    const { extra, ...about } = this.about(entity, rowId);
    const before = JSON.parse(from) as unknown;
    const after = JSON.parse(to) as unknown;
    const say = (
      what: string,
      a: string | null = null,
      b: string | null = null,
    ): ActivityLine => ({ ...about, what, before: a, after: b });
    const both = (what: string, word: (value: unknown) => string) =>
      say(what, word(before), word(after));
    const added = field === "$created";
    const restored = field === "deleted_at" && after === null;

    if (entity === "transaction_tags")
      return added || restored
        ? say("Tag", null, extra ?? "A tag")
        : say("Tag", extra ?? "A tag", null);
    if (entity === "ai_suggestions")
      return say("Suggested", null, extra ?? "A category");
    if (entity === "transfer_pairs")
      return say(added || restored ? "Linked as a transfer" : "Unlinked");
    if (added) {
      const row = this.row(entity, rowId);
      const cents = row?.amount_cents ?? row?.balance_cents;
      return cents != null && entity !== "recurrings"
        ? say("Set to", null, money(Number(cents)))
        : say("Added");
    }
    if (field === "deleted_at")
      return say(restored ? "Brought back" : "Removed");
    const text = (none: string) => (value: unknown) =>
      value === null || value === "" ? none : clipped(String(value));
    const flag = (yes: string, no: string) => (value: unknown) =>
      value ? yes : no;
    switch (field) {
      case "category_id":
        return both("Category", (id) =>
          id === null
            ? "None"
            : (this.name("categories", id) ?? "A removed category"),
        );
      case "group_id":
        return both(
          "Group",
          (id) => this.name("category_groups", id) ?? "A removed group",
        );
      case "merchant":
      case "name":
      case "user_name":
        return both("Name", text("None"));
      case "notes":
        return both("Note", text("None"));
      case "reviewed":
        return both("Review", flag("Reviewed", "To review"));
      case "excluded":
        return both("Totals", flag("Left out", "Counted"));
      case "enabled":
        return both("Rule", flag("On", "Off"));
      case "user_type":
        return both("Type", (type) =>
          type === null ? "Worked out" : (TYPES[String(type)] ?? String(type)),
        );
      case "average_months":
        return both("Spending average", (n) => `${n} months`);
      case "start_date":
        return both("Start date", text("None"));
      case "spread_months":
        return both("Spread", (n) =>
          Number(n) > 1 ? `Over ${n} months` : "Not spread",
        );
      case "$splits":
        return both("Split", (parts) =>
          Array.isArray(parts) && parts.length
            ? `${parts.length} parts`
            : "Not split",
        );
      case "position":
      case "priority":
        return say("Moved");
    }
    if (field.endsWith("_cents"))
      return both(field === "balance_cents" ? "Balance" : "Amount", (cents) =>
        cents === null ? "None" : money(Number(cents)),
      );
    return say("Changed");
  }
}

function linesOf(db: Db, words: Words, id: string, most: number) {
  const rows = db
    .prepare(
      `SELECT a.entity, a.row_id rowId, a.field, a.before, a.after
 FROM audit_log a WHERE a.batch_id=? AND ${SHOWN}
 ORDER BY a.field<>'$created', a.rowid LIMIT ?`,
    )
    .all(id, most) as {
    entity: string;
    rowId: string;
    field: string;
    before: string;
    after: string;
  }[];
  const seen = new Set<string>();
  return rows
    .map((r) => words.line(r.entity, r.rowId, r.field, r.before, r.after))
    .filter((line) => {
      const key = JSON.stringify(line);
      return !seen.has(key) && !!seen.add(key);
    });
}

type Batch = {
  id: string;
  at: string;
  actor: "user" | "agent";
  agentId: string | null;
  agentName: string | null;
  undoes: string | null;
  undone: number;
};
const NEWS = (id: string) =>
  `EXISTS(SELECT 1 FROM audit_log a WHERE a.batch_id=${id} AND ${SHOWN})`;
const SELECT = `SELECT b.id, b.created_at at, b.actor, b.actor_id agentId,
 m.label agentName, b.undoes,
 EXISTS(SELECT 1 FROM audit_batches u WHERE u.undoes=b.id AND ${NEWS("u.id")}
  AND NOT EXISTS(SELECT 1 FROM audit_batches v WHERE v.undoes=u.id)) undone
 FROM audit_batches b LEFT JOIN mcp_tokens m ON m.id=b.actor_id
 WHERE b.actor IN ('user','agent')`;

function activityOf(db: Db, words: Words, b: Batch, most: number): Activity {
  const { title, count } = titleOf(db, b.id);
  return {
    id: b.id,
    at: b.at,
    actor: b.actor,
    agent:
      b.actor === "agent"
        ? { id: b.agentId ?? "", name: b.agentName ?? "An agent" }
        : null,
    title: b.undoes
      ? `Undid: ${titleOf(db, b.undoes).title.replace(/^\w/, (c) => c.toLowerCase())}`
      : title,
    count,
    lines: linesOf(db, words, b.id, most),
    undo: b.undoes !== null,
    undone: b.undone === 1,
  };
}

/** `by` is an agent's id, or "user" for the person's own changes. */
export function listActivity(
  db: Db,
  page: { by?: string; cursor?: string; limit: number },
) {
  const cursor = decodeCursor(page.cursor, "string");
  const { by } = page;
  const who =
    by === undefined
      ? ""
      : by === "user"
        ? " AND b.actor='user'"
        : " AND b.actor='agent' AND b.actor_id=?";
  const rows = db
    .prepare(
      `${SELECT}${who}${cursor ? " AND b.rowid<(SELECT rowid FROM audit_batches WHERE id=?)" : ""} AND ${NEWS("b.id")}
 ORDER BY b.rowid DESC LIMIT ?`,
    )
    .all(
      ...(who.includes("?") ? [by] : []),
      ...(cursor ? [cursor.id] : []),
      page.limit + 1,
    ) as Batch[];
  const { items, nextCursor } = takePage(rows, page.limit, (row) => row.id);
  const words = new Words(db);
  return {
    items: items.map((b) => activityOf(db, words, b, FIRST_LINES)),
    nextCursor,
  };
}

export function getActivity(db: Db, id: string): Activity | undefined {
  const batch = db.prepare(`${SELECT} AND b.id=?`).get(id) as Batch | undefined;
  return batch && activityOf(db, new Words(db), batch, MOST_LINES);
}

/** Every agent that has changed something, removed ones too. */
export const activeAgents = (db: Db) =>
  db
    .prepare(
      `SELECT m.id, coalesce(m.label,'An agent') name FROM mcp_tokens m
 WHERE EXISTS(SELECT 1 FROM audit_batches b WHERE b.actor='agent' AND b.actor_id=m.id)
 ORDER BY name, m.id`,
    )
    .all() as { id: string; name: string }[];

// What Undo left alone.

const REASONS: Record<string, string> = {
  "missing row": "it is no longer there",
  "still in use": "it is in use elsewhere",
  "tag still in use": "the tag is in use elsewhere",
  "splits or parent changed": "its split or amount changed since",
  "conflict with current data": "something newer is in its place",
};
export type SkipWords = Pick<ActivityLine, "subject" | "what"> & {
  why: string;
};
const MOST_SKIPS = 50;

/** The first of them, said for a reader. */
export function skipWords(db: Db, skipped: readonly Skip[]): SkipWords[] {
  const words = new Words(db);
  const said = new Map<string, SkipWords>();
  for (const { entity, rowId, field, reason } of skipped) {
    if (said.size >= MOST_SKIPS) break;
    if (HIDDEN.includes(field) || HIDDEN_ENTITIES.includes(entity)) continue;
    if (entity === "ai_suggestions" && field !== "$created") continue;
    const { subject, what } = words.line(entity, rowId, field, "null", "null");
    const why = REASONS[reason] ?? "it was changed again since";
    said.set(rowId + field, { subject, what, why });
  }
  return [...said.values()];
}

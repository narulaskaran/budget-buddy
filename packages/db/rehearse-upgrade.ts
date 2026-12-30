// Upgrade rehearsal: a database made at every earlier migration, filled with
// sample rows, upgraded as the server would, must keep every value it had. The
// old databases come from the migration files each run.
//
//   node packages/db/rehearse-upgrade.ts
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { open, type Db } from "./src/database.ts";
import { credentials, loadKey } from "./src/secrets.ts";
import { migrate, migrations, start, type Paths } from "./src/storage.ts";

const token = "sample-access-" + randomBytes(8).toString("hex");

const stored = {
  spending: { type: "regular", type_reason: "default", pair_candidate: 1 },
  paired: { type: "transfer", type_reason: "transfer-pair", pair_candidate: 0 },
  chosen: { type: "income", type_reason: "user", pair_candidate: 0 },
  gone: {},
};
type Was = keyof typeof stored;

/** Only what the first schema already had, so it goes into every version. */
function sample(db: Db, key: Buffer) {
  const add = (table: string, row: Record<string, string | number | null>) => {
    const names = Object.keys(row);
    return db
      .prepare(
        `INSERT INTO ${table}(${names}) VALUES(${names.map(() => "?")}) RETURNING id`,
      )
      .pluck()
      .get(...Object.values(row)) as string;
  };
  const connection = add("connections", { environment: "mock" });
  credentials(db, key).commit(connection, token);
  const account = (kind: string, balance: number) =>
    add("accounts", {
      kind,
      connection_id: connection,
      provider_id: kind,
      balance_cents: balance,
    });
  const checking = account("checking", 200000),
    card = account("credit", -200000),
    brokerage = account("investment", 1000000);
  const group = add("category_groups", { name: "Everyday" });
  const groceries = add("categories", { name: "Groceries", group_id: group });
  add("budget_baselines", {
    category_id: groceries,
    from_month: "2026-02",
    amount_cents: 60000,
  });
  add("budget_overrides", {
    category_id: groceries,
    month: "2026-03",
    amount_cents: 50000,
  });
  // What the app had worked out and stored for the row. Written out, because
  // today's typing code can't run against an old schema.
  const has = new Set(
    (db.pragma("table_info(transactions)") as { name: string }[]).map(
      (column) => column.name,
    ),
  );
  const typed = (id: string, was: Was) => {
    for (const [name, value] of Object.entries(stored[was]))
      if (has.has(name))
        db.prepare(`UPDATE transactions SET ${name}=? WHERE id=?`).run(
          value,
          id,
        );
    return id;
  };
  const txn = (
    account_id: string,
    date: string,
    amount_cents: number,
    was: Was,
    extra: Record<string, string | number> = {},
  ) =>
    typed(
      add("transactions", {
        account_id,
        date,
        amount_cents,
        merchant: "Corner shop",
        description: "CORNER SHOP",
        ...extra,
      }),
      was,
    );
  const shop = txn(checking, "2026-03-02", -10000, "spending", {
    notes: "weekly shop",
  });
  for (const amount_cents of [-6000, -4000])
    add("transaction_splits", {
      transaction_id: shop,
      amount_cents,
      category_id: groceries,
    });
  const out = txn(checking, "2026-03-03", -80000, "paired"),
    into = txn(card, "2026-03-05", 80000, "paired");
  add("transfer_pairs", { out_id: out, in_id: into });
  txn(checking, "2026-02-27", 500000, "chosen", { user_type: "income" });
  txn(card, "2026-03-07", -4200, "spending", { pending: 1 });
  txn(card, "2026-03-08", -1999, "spending", { excluded: 1 });
  txn(card, "2026-03-09", -10000, "spending", { spread_months: 3 });
  txn(checking, "2026-03-09", -777, "gone", { deleted_at: "2026-03-10" });
  const tag = add("tags", { name: "trip" });
  add("transaction_tags", { transaction_id: shop, tag_id: tag });
  for (const account_id of [checking, card, brokerage])
    add("balance_snapshots", {
      account_id,
      date: "2026-03-09",
      balance_cents: account_id === card ? -200000 : 200000,
    });
  const security = add("securities", {
    connection_id: connection,
    provider_id: "index",
  });
  add("holding_snapshots", {
    account_id: brokerage,
    security_id: security,
    date: "2026-03-09",
    quantity: 41.25,
    value_cents: 950000,
  });
}

// The app's own bookkeeping, and the search index, which is checked by count.
const skipped = /^(sqlite_|transaction_search|typing_queue$|sync_clock$)/;
// The one column every write moves. Every other value must come through.
const moves = new Set(["sync_seq"]);

const has = (db: Db, name: string) =>
  Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE name=?").get(name));

/** Every table and column of the old schema. */
function columns(db: Db) {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
    .pluck()
    .all() as string[];
  return tables
    .filter((table) => !skipped.test(table))
    .map((table) => ({
      table,
      names: (db.pragma(`table_info(${table})`) as { name: string }[])
        .map((column) => column.name)
        .filter((name) => !moves.has(name)),
    }));
}

type Row = Record<string, unknown>;

function read(db: Db, shape: ReturnType<typeof columns>) {
  return shape.map(({ table, names }) => {
    const list = names.map((name) => `"${name}"`);
    return {
      table,
      rows: db
        .prepare(`SELECT ${list} FROM ${table} ORDER BY ${list}`)
        .all() as Row[],
    };
  });
}

/** What budgets and cash flow add up to, where the old schema could say. */
function ledger(db: Db, beforeUpgrade = false) {
  if (!has(db, "v_ledger_lines")) return;
  return db
    .prepare(
      `SELECT substr(budget_date,1,7) AS month, type,
        ${beforeUpgrade ? "CASE WHEN pending THEN 0 ELSE counts_as_spending END" : "counts_as_spending"} AS counted,
        count(*) AS lines, sum(amount_cents) AS cents
       FROM v_ledger_lines GROUP BY 1,2,3 ORDER BY 1,2,3`,
    )
    .all();
}

function compare(
  before: ReturnType<typeof read>,
  after: ReturnType<typeof read>,
  from: string,
) {
  for (const [i, { table, rows }] of before.entries())
    assert.deepStrictEqual(after[i].rows, rows, `${table} after ${from}`);
}

export function rehearse(steps = migrations()) {
  // With nothing earlier to upgrade from, the gate would check nothing.
  if (steps.length < 2) throw Error("No earlier migration to rehearse");
  const done: string[] = [];
  for (let version = 1; version < steps.length; version++) {
    const from = steps[version - 1].name;
    const dir = mkdtempSync(join(tmpdir(), "buddy-upgrade-"));
    try {
      const paths: Paths = {
        file: join(dir, "budget-buddy.db"),
        backups: join(dir, "backups"),
      };
      const key = loadKey(join(dir, "secret.key"), undefined, true);
      migrate(paths, key, steps.slice(0, version));
      let db = open(paths.file);
      let shape: ReturnType<typeof columns>,
        before: ReturnType<typeof read>,
        sums: ReturnType<typeof ledger>,
        total: unknown;
      try {
        sample(db, key);
        shape = columns(db);
        before = read(db, shape);
        // Project the old rows onto the posted-only rule. Check the upgraded view as-is.
        sums = ledger(db, true);
        total = db
          .prepare(
            "SELECT sum(amount_cents) FROM transactions WHERE deleted_at IS NULL AND voided=0",
          )
          .pluck()
          .get();
      } finally {
        db.close();
      }
      const store = start(paths, steps);
      try {
        db = store.db;
        assert.equal(
          db.pragma("user_version", { simple: true }),
          steps.length,
          from,
        );
        compare(before, read(db, shape), from);
        if (sums)
          assert.deepStrictEqual(ledger(db), sums, `ledger after ${from}`);
        assert.equal(
          credentials(db, store.key).accessToken(
            db.prepare("SELECT id FROM connections").pluck().get() as string,
          ),
          token,
          from,
        );
        // Search was added after the first version, so it must be backfilled.
        assert.equal(
          db.prepare("SELECT count(*) FROM transaction_search").pluck().get(),
          db
            .prepare(
              "SELECT count(*) FROM transactions WHERE deleted_at IS NULL",
            )
            .pluck()
            .get(),
          `search after ${from}`,
        );
        // Split parts stand in for their parent; spread lines add back up.
        assert.equal(
          db
            .prepare("SELECT sum(amount_cents) FROM v_ledger_lines")
            .pluck()
            .get(),
          total,
          `ledger total after ${from}`,
        );
      } finally {
        store.close();
      }
      const copies = readdirSync(join(paths.backups, "budget-buddy.db"));
      assert.equal(
        copies.filter((name) => name.startsWith("pre-migration-")).length,
        1,
        `backup before upgrading ${from}`,
      );
      done.push(from);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  return done;
}

if (process.argv[1] === import.meta.filename) {
  const done = rehearse();
  console.log(
    `Upgrade rehearsal OK: ${done.length} earlier versions keep their totals (${done.join(", ")})`,
  );
}

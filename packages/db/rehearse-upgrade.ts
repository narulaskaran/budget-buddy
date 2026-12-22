// Upgrade rehearsal: a database made at every earlier migration, filled with
// sample rows, upgraded as the server would, must keep its money. The old
// databases come from the migration files each run.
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
  const txn = (
    account_id: string,
    date: string,
    amount_cents: number,
    extra: Record<string, string | number> = {},
  ) =>
    add("transactions", {
      account_id,
      date,
      amount_cents,
      merchant: "Corner shop",
      description: "CORNER SHOP",
      ...extra,
    });
  const shop = txn(checking, "2026-03-02", -10000, { notes: "weekly shop" });
  for (const amount_cents of [-6000, -4000])
    add("transaction_splits", {
      transaction_id: shop,
      amount_cents,
      category_id: groceries,
    });
  const out = txn(checking, "2026-03-03", -80000),
    into = txn(card, "2026-03-05", 80000);
  add("transfer_pairs", { out_id: out, in_id: into });
  txn(checking, "2026-02-27", 500000);
  txn(card, "2026-03-07", -4200, { pending: 1 });
  txn(card, "2026-03-08", -1999, { excluded: 1 });
  txn(card, "2026-03-09", -10000, { spread_months: 3 });
  txn(checking, "2026-03-09", -777, { deleted_at: "2026-03-10" });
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

// Bookkeeping the app may rewrite, and the search index's own tables.
const skipped = /^(sqlite_|transaction_search_|typing_queue$|sync_clock$)/;
// What a person would miss. Derived typing may rightly change in an upgrade.
const kept =
  /(^id$|_id$|_cents$|(^|_)date$|month$|^quantity$|^deleted_at$|^pending$|^excluded$|^spread_months$|^description$|^notes$|^ciphertext$|^digest$)/;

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
        .filter(
          (name) => kept.test(name) && !name.startsWith("inherited_category"),
        ),
    }))
    .filter((entry) => entry.names.length);
}

/** Every kept value, plus the totals a person would check by eye. */
export function totals(db: Db, shape: ReturnType<typeof columns>) {
  const sum = (sql: string) => db.prepare(sql).pluck().get() as number;
  return {
    netWorth: sum(
      "SELECT sum(balance_cents) FROM accounts WHERE deleted_at IS NULL",
    ),
    transactions: sum(
      "SELECT sum(amount_cents) FROM transactions WHERE deleted_at IS NULL AND voided=0",
    ),
    rows: Object.fromEntries(
      shape.map(({ table, names }) => [
        table,
        db.prepare(`SELECT ${names} FROM ${table} ORDER BY ${names}`).all(),
      ]),
    ),
  };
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
      let shape: ReturnType<typeof columns>, before: ReturnType<typeof totals>;
      try {
        sample(db, key);
        shape = columns(db);
        before = totals(db, shape);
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
        assert.deepStrictEqual(totals(db, shape), before, `after ${from}`);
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
        if (
          db
            .prepare("SELECT 1 FROM sqlite_master WHERE name='v_ledger_lines'")
            .get()
        )
          assert.equal(
            db
              .prepare("SELECT sum(amount_cents) FROM v_ledger_lines")
              .pluck()
              .get(),
            before.transactions,
            `ledger after ${from}`,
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

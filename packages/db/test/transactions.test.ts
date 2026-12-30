import { overviewPage } from "../src/analytics.ts";
import assert from "node:assert/strict";
import { expect, test } from "vitest";
import { parseFilter, type Filter } from "../src/filters.ts";
import { undo } from "../src/audit.ts";
import {
  applyBulk,
  getTransaction,
  listTransactions,
  patchTransaction,
  setSplits,
  transactionTotals,
  TransactionError,
} from "../src/transactions.ts";
import { createRule, getRule, updateRule } from "../src/rules.ts";
import { retype } from "../src/typing.ts";
import { ledgerRows } from "../src/ledger.ts";
import { bigLedger } from "./big-ledger.ts";
import { setup } from "./helpers.ts";

function ledger() {
  const { db } = setup();
  const checking = db
    .prepare(
      "INSERT INTO accounts(kind,currency) VALUES('checking','USD') RETURNING id",
    )
    .pluck()
    .get() as string;
  const euro = db
    .prepare(
      "INSERT INTO accounts(kind,currency) VALUES('checking','EUR') RETURNING id",
    )
    .pluck()
    .get() as string;
  const group = db
    .prepare("INSERT INTO category_groups(name) VALUES('Food') RETURNING id")
    .pluck()
    .get() as string;
  const groceries = db
    .prepare(
      "INSERT INTO categories(name,group_id) VALUES('Groceries',?) RETURNING id",
    )
    .pluck()
    .get(group) as string;
  const dining = db
    .prepare(
      "INSERT INTO categories(name,group_id) VALUES('Dining',?) RETURNING id",
    )
    .pluck()
    .get(group) as string;
  const insert = db.prepare(
    `INSERT INTO transactions(account_id,date,amount_cents,merchant,description,category_id,category_source)
 VALUES(?,?,?,?,?,?,?) RETURNING id`,
  );
  const market = insert
    .pluck()
    .get(
      checking,
      "2026-03-10",
      -10000,
      "Market",
      "MARKET",
      groceries,
      "provider",
    ) as string;
  insert.run(checking, "2026-03-09", -2500, "Cafe", "CAFE", dining, "provider");
  insert.run(checking, "2026-03-08", -1800, "Corner", "CORNER", null, "none");
  insert.run(euro, "2026-03-07", -4000, "Hotel", "HOTEL", dining, "provider");
  retype(db);
  return { db, checking, groceries, dining, market };
}

test("totals come from ledger lines, skip other currencies, and count a split once", () => {
  const { db, groceries, dining, market } = ledger();
  const before = transactionTotals(db, {});
  expect(before.foreignCount).toBe(1);
  expect(before.moneyOutCents).toBe(10000 + 2500 + 1800);
  setSplits(db, market, [
    { categoryId: groceries, amountCents: -6000 },
    { categoryId: dining, amountCents: -4000 },
  ]);
  expect(transactionTotals(db, {}).moneyOutCents).toBe(10000 + 2500 + 1800);
  expect(
    transactionTotals(db, parseFilter({ categories: groceries })).moneyOutCents,
  ).toBe(6000);
});

test("NOT category keeps uncategorized rows", () => {
  const { db, groceries } = ledger();
  const rows = listTransactions(
    db,
    parseFilter({ notCategories: [groceries] }),
    { limit: 20 },
  );
  expect(rows.items.map((row) => row.merchant).sort()).toEqual([
    "Cafe",
    "Corner",
    "Hotel",
  ]);
});

test("the user's category is recorded, clearing restores the bank, bulk refuses a changed count", () => {
  const { db, dining, groceries, market } = ledger();
  db.prepare(
    "INSERT INTO category_provider_keys(provider_key,category_id) VALUES('FOOD_GROCERIES',?)",
  ).run(groceries);
  db.prepare(
    "UPDATE transactions SET plaid_detailed='FOOD_GROCERIES' WHERE id=?",
  ).run(market);
  patchTransaction(db, market, { categoryId: dining });
  expect(getTransaction(db, market).categorySource).toBe("user");
  expect(getTransaction(db, market).categoryId).toBe(dining);
  patchTransaction(db, market, { categoryId: null });
  expect(getTransaction(db, market).categoryId).toBe(groceries);
  expect(getTransaction(db, market).categorySource).toBe("provider");
  expect(() =>
    applyBulk(db, { filter: parseFilter({ search: "Cafe" }) }, 99, {
      reviewed: true,
    }),
  ).toThrow(TransactionError);
  const ok = applyBulk(db, { filter: parseFilter({ search: "Cafe" }) }, 1, {
    reviewed: true,
  });
  expect(ok.count).toBe(1);
  expect(() =>
    patchTransaction(db, market, { amountCents: 1 } as never),
  ).toThrow(/Bank amounts/);
});

test("undoing an older category edit leaves the newer choice and its user source", () => {
  const { db, dining, groceries, market } = ledger();
  const first = patchTransaction(db, market, { categoryId: dining });
  patchTransaction(db, market, { categoryId: groceries });
  undo(db, { actor: "user" }, first.batch!);
  expect(getTransaction(db, market).categoryId).toBe(groceries);
  expect(getTransaction(db, market).categorySource).toBe("user");
});

test("voided and replaced pending rows are missing, as in the list", () => {
  const { db, market } = ledger();
  db.prepare("UPDATE transactions SET voided=1 WHERE id=?").run(market);
  expect(() => getTransaction(db, market)).toThrow(TransactionError);
  expect(() => patchTransaction(db, market, { notes: "no" })).toThrow(
    TransactionError,
  );
});

function steps() {
  const made = ledger();
  const { db } = made;
  const other = db
    .prepare(
      "INSERT INTO categories(name,group_id) SELECT 'Other',group_id FROM categories WHERE id=? RETURNING id",
    )
    .pluck()
    .get(made.groceries) as string;
  return { ...made, other };
}

test("undo steps back one change at a time, and forward again", () => {
  const { db, market, dining, groceries, other } = steps();
  const undo2 = (batch: string) => undo(db, { actor: "user" }, batch);
  const category = () => getTransaction(db, market).categoryId;
  const first = patchTransaction(db, market, { categoryId: dining }).batch!;
  const second = patchTransaction(db, market, { categoryId: other }).batch!;
  // While the second stands, the first is not the user's to lose.
  expect(undo2(first).skipped.length).toBeGreaterThan(0);
  expect(category()).toBe(other);
  const back = undo2(second);
  expect(back.skipped).toEqual([]);
  expect(category()).toBe(dining);
  // Bringing the second back puts it in the way again.
  const forward = undo2(back.batch);
  expect(category()).toBe(other);
  expect(undo2(first).skipped.length).toBeGreaterThan(0);
  expect(undo2(forward.batch).skipped).toEqual([]);
  expect(undo2(first).skipped).toEqual([]);
  expect(getTransaction(db, market)).toMatchObject({
    categoryId: groceries,
    categorySource: "provider",
  });
  // Twice does nothing.
  expect(undo2(first).skipped.length).toBeGreaterThan(0);
  expect(category()).toBe(groceries);
});

test("a rule that was renamed and named back can be undone", () => {
  const { db, dining } = steps();
  const made = createRule(db, {
    name: "One",
    conditions: { all: [{ field: "merchant", op: "eq", value: "Market" }] },
    actions: { categoryId: dining },
  });
  const renamed = updateRule(db, made.id, { name: "Two" }).batch!;
  const user = { actor: "user" } as const;
  expect(undo(db, user, made.batch).skipped).toHaveLength(1);
  undo(db, user, renamed);
  expect(undo(db, user, made.batch).skipped).toEqual([]);
  expect(() => getRule(db, made.id)).toThrow();
});

test("totals by category and group are those of the lines themselves", () => {
  const { db } = setup();
  bigLedger(db, 6000);
  const lines = ledgerRows(db);
  // The cases the category lookup could miss: refunds that take their
  // purchase's category, and split rows.
  assert.ok(
    db
      .prepare(
        "SELECT 1 FROM transactions WHERE inherits_category=1 AND inherited_category_id IS NOT NULL AND category_id IS NOT inherited_category_id",
      )
      .get(),
  );
  assert.ok(lines.some((l) => l.splitId));
  const check = (filter: Filter, wanted: typeof lines) =>
    assert.deepEqual(
      transactionTotals(db, filter),
      {
        count: new Set(wanted.map((l) => l.transactionId)).size,
        foreignCount: new Set(
          wanted.filter((l) => l.foreign).map((l) => l.transactionId),
        ).size,
        moneyInCents: sum(
          wanted,
          (l) => !l.pending && !l.foreign && l.amountCents > 0,
        ),
        moneyOutCents:
          0 - sum(wanted, (l) => !l.pending && !l.foreign && l.amountCents < 0),
        netCents: sum(wanted, (l) => !l.pending && !l.foreign),
        netSpendCents: 0 - sum(wanted, (l) => l.countsAsSpending),
      },
      JSON.stringify(filter),
    );
  const sum = (from: typeof lines, which: (l: (typeof lines)[0]) => boolean) =>
    from.filter(which).reduce((n, l) => n + l.amountCents, 0);
  const categories = [...new Set(lines.map((l) => l.categoryId))];
  for (const id of categories) {
    check(
      { categories: [id] },
      lines.filter((l) => l.categoryId === id),
    );
    if (id)
      check(
        { categories: [id, null] },
        lines.filter((l) => l.categoryId === id || !l.categoryId),
      );
  }
  for (const id of new Set(lines.map((l) => l.groupId)))
    if (id) {
      const inGroup = lines.filter((l) => l.groupId === id);
      check({ groups: [id] }, inGroup);
      const one = inGroup[0]!.categoryId!;
      check(
        { groups: [id], categories: [one] },
        inGroup.filter((l) => l.categoryId === one),
      );
    }
});

test("split parts come back in the order they were saved", () => {
  const { db, market, groceries, dining } = ledger();
  // Ids made in the same millisecond sort at random, so one try proves little.
  for (let round = 0; round < 20; round++) {
    const total = getTransaction(db, market).amountCents;
    const parts = [
      { categoryId: groceries, amountCents: -1 },
      { categoryId: dining, amountCents: -2 },
      { categoryId: groceries, amountCents: -3 },
      { categoryId: dining, amountCents: total + 6 },
    ];
    const { batch } = setSplits(db, market, parts);
    const read = getTransaction(db, market).splits;
    assert.deepEqual(
      read.map((p) => p.amountCents),
      parts.map((p) => p.amountCents),
    );
    // Changes saved before this listed the parts by id. They undo as well.
    const row = db
      .prepare(
        "SELECT rowid, after FROM audit_log WHERE batch_id=? AND field='$splits'",
      )
      .get(batch) as { rowid: number; after: string };
    const byId = (JSON.parse(row.after) as { id: string }[]).toSorted((a, b) =>
      a.id < b.id ? -1 : 1,
    );
    db.prepare("UPDATE audit_log SET after=? WHERE rowid=?").run(
      JSON.stringify(byId),
      row.rowid,
    );
    assert.deepEqual(undo(db, { actor: "user" }, batch!).skipped, []);
    assert.deepEqual(getTransaction(db, market).splits, []);
  }
});

test("pending charges and credits lead every page sequence without changing posted money", () => {
  const { db, checking } = ledger();
  const before = transactionTotals(db, {});
  const page = () => overviewPage(db, "2026-03-10");
  const original = page();
  const insert = db
    .prepare(
      "INSERT INTO transactions(account_id,date,amount_cents,merchant,pending,type) VALUES(?, '2026-03-01', ?, 'Rental', 1,'regular') RETURNING id",
    )
    .pluck();
  const charge = insert.get(checking, -4500) as string;
  const credit = insert.get(checking, 6000) as string;
  expect(page().pending).toEqual({
    count: 2,
    chargesCents: 4500,
    creditsCents: 6000,
    foreignCount: 0,
  });
  expect(page().summary).toEqual(original.summary);
  expect(page().net).toEqual(original.net);
  expect(transactionTotals(db, {})).toEqual({
    ...before,
    count: before.count + 2,
  });
  const first = listTransactions(db, {}, { limit: 1 });
  const next = listTransactions(
    db,
    {},
    { limit: 2, cursor: first.nextCursor! },
  );
  expect(new Set([first.items[0]!.id, next.items[0]!.id])).toEqual(
    new Set([charge, credit]),
  );
  expect(next.items[1]!.merchant).toBe("Market");
  db.prepare("UPDATE transactions SET deleted_at='2026-03-11' WHERE id=?").run(
    credit,
  );
  db.prepare(
    "UPDATE transactions SET pending=0, amount_cents=-4800 WHERE id=?",
  ).run(charge);
  expect(page().pending.count).toBe(0);
  expect(page().summary.netSpendCents).toBe(
    original.summary.netSpendCents + 4800,
  );
  expect(page().net.spendingCents).toBe(original.net.spendingCents + 4800);
});

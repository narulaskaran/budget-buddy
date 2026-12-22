import { expect, test } from "vitest";
import { parseFilter } from "../src/filters.ts";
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

test("NOT category keeps uncategorised rows", () => {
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
      "INSERT INTO categories(name,group_id) SELECT 'Other',group_id FROM categories LIMIT 1 RETURNING id",
    )
    .pluck()
    .get() as string;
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

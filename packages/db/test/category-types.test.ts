// A category belongs to one type. Nobody's choice may file a transaction under
// a category of another type, wherever the choice is made.
import { expect, test } from "vitest";
import { changeTransactions } from "../src/agent-edits.ts";
import {
  createCategory,
  createGroup,
  deleteCategory,
  mergeCategories,
  mergeGroups,
  updateCategory,
  updateGroup,
} from "../src/catalog.ts";
import { getCategory, listCategoryGroups } from "../src/categories.ts";
import type { Db } from "../src/database.ts";
import { loadLabels } from "../src/labels.ts";
import { learn, setLearning } from "../src/learn.ts";
import { answerReview, listReview, questionsFirst } from "../src/review.ts";
import { applyRules, createRule, updateRule } from "../src/rules.ts";
import { categoryForPlaid, seedStarterCategories } from "../src/starter.ts";
import { migrations, start } from "../src/storage.ts";
import { suggestCategories } from "../src/suggestions.ts";
import {
  applyBulk,
  getTransaction,
  patchTransaction,
  setSplits,
  undoBatch,
} from "../src/transactions.ts";
import { retype } from "../src/typing.ts";
import { paths, setup } from "./helpers.ts";

const FOOD = "FOOD_AND_DRINK_RESTAURANT",
  MOVE = "TRANSFER_OUT_ACCOUNT_TRANSFER";

function world() {
  const { db } = setup();
  seedStarterCategories(db);
  const one = (sql: string, ...args: unknown[]) =>
    db
      .prepare(sql + " RETURNING id")
      .pluck()
      .get(...args) as string;
  const account = one("INSERT INTO accounts(kind) VALUES('checking')");
  const food = categoryForPlaid(db, FOOD)!,
    pay = categoryForPlaid(db, "INCOME_WAGES")!,
    savings = categoryForPlaid(db, "TRANSFER_OUT_SAVINGS")!,
    move = categoryForPlaid(db, MOVE)!;
  const add = (merchant: string, plaid: string | null, cents = -2500) => {
    const bank = categoryForPlaid(db, plaid);
    const id = one(
      `INSERT INTO transactions(account_id,date,amount_cents,merchant,bank_merchant,plaid_primary,plaid_detailed,category_id,category_source)
 VALUES(?,'2026-03-01',?,?,?,?,?,?,?)`,
      account,
      cents,
      merchant,
      merchant,
      plaid?.match(/^(FOOD_AND_DRINK|INCOME|TRANSFER_OUT|TRANSFER_IN)/)?.[0] ??
        null,
      plaid,
      bank,
      bank ? "provider" : "none",
    );
    retype(db);
    return id;
  };
  const row = (id: string) => {
    const t = getTransaction(db, id);
    return [t.type, t.categoryId, t.categorySource];
  };
  const agent = one(
    "INSERT INTO mcp_tokens(label,hash,scope,created_at) VALUES('Agent','x','write','2026-01-01')",
  );
  return { db, one, account, food, pay, savings, move, add, row, agent };
}
const groupId = (db: Db, name: string) =>
  listCategoryGroups(db, { limit: 50 }).items.find((g) => g.name === name)!.id;

test("the starter groups say what they are for, and card payments are transfers", () => {
  const { db, food, pay, savings } = world();
  const types = listCategoryGroups(db, { limit: 50 }).items.map((g) => [
    g.name,
    g.type,
  ]);
  expect(types.filter(([, type]) => type !== "regular")).toEqual([
    ["Income", "income"],
    ["Transfers", "transfer"],
  ]);
  expect(
    [
      food,
      pay,
      savings,
      categoryForPlaid(db, "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT")!,
    ].map((id) => getCategory(db, id)!.type),
  ).toEqual(["regular", "income", "transfer", "transfer"]);
});

test("a category needs its own type, and both can change at once", () => {
  const { db, food, pay, savings, add, row } = world();
  const id = add("Trattoria", FOOD);
  for (const categoryId of [pay, savings])
    expect(() => patchTransaction(db, id, { categoryId })).toThrow(
      /Change the type/,
    );
  expect(() =>
    patchTransaction(db, id, { type: "income", categoryId: food }),
  ).toThrow(/for spending/);
  expect(row(id)).toEqual(["regular", food, "provider"]);
  patchTransaction(db, id, { type: "income", categoryId: pay });
  expect(row(id)).toEqual(["income", pay, "user"]);
});

test("a bulk edit is all or nothing", () => {
  const { db, food, pay, add, row } = world();
  const ids = [add("Trattoria", FOOD), add("Work", "INCOME_WAGES", 90000)];
  const before = ids.map(row);
  expect(() => applyBulk(db, { ids }, 2, { categoryId: food })).toThrow(
    /Change the type/,
  );
  expect(ids.map(row)).toEqual(before);
  applyBulk(db, { ids }, 2, { categoryId: pay, type: "income" });
  expect(ids.map(row)).toEqual([
    ["income", pay, "user"],
    ["income", pay, "user"],
  ]);
});

test("a new type takes away a category that no longer fits, and undo brings it back", () => {
  const { db, food, move, add, row } = world();
  const id = add("Trattoria", FOOD);
  patchTransaction(db, id, { categoryId: food });
  const { batch } = patchTransaction(db, id, { type: "transfer" });
  expect(row(id)).toEqual(["transfer", null, "none"]);
  undoBatch(db, batch!);
  expect(row(id)).toEqual(["regular", food, "user"]);
  // The bank's own category comes back where it fits.
  const moved = add("Brokerage", MOVE);
  patchTransaction(db, moved, { type: "regular", categoryId: food });
  patchTransaction(db, moved, { type: "transfer" });
  expect(row(moved)).toEqual(["transfer", move, "provider"]);
  // Clearing a choice doesn't bring back a bank category of another type.
  patchTransaction(db, moved, { type: "regular", categoryId: food });
  patchTransaction(db, moved, { categoryId: null });
  expect(row(moved)).toEqual(["regular", null, "none"]);
});

test("likely categories are of the row's own type", () => {
  const { db, food, pay, add } = world();
  patchTransaction(db, add("Shop", FOOD), { categoryId: food });
  patchTransaction(db, add("Shop", "INCOME_WAGES", 5000), { categoryId: pay });
  const waiting = [add("Shop", FOOD), add("Shop", "INCOME_WAGES", 5000)];
  for (const id of waiting)
    db.prepare("INSERT INTO guesses VALUES(?,'regular',0.9,?,0.9)").run(
      id,
      food,
    );
  retype(db);
  const offered = new Map(
    listReview(db, { limit: 50 }).items.map((i) => [
      i.id,
      i.likelyCategories.map((c) => c.id),
    ]),
  );
  expect(waiting.map((id) => offered.get(id))).toEqual([[food], [pay]]);
});

test("going back to the first type brings the bank's category back", () => {
  const { db, food, add, row } = world();
  const id = add("Cafe", FOOD);
  patchTransaction(db, id, { type: "transfer" });
  expect(row(id)).toEqual(["transfer", null, "none"]);
  patchTransaction(db, id, { type: "regular" });
  expect(row(id)).toEqual(["regular", food, "provider"]);
});

test("clearing the type drops what no longer fits the one worked out", () => {
  const { db, food, pay, add, row } = world();
  const id = add("Cafe", FOOD);
  patchTransaction(db, id, { type: "income", categoryId: pay });
  const { batch } = patchTransaction(db, id, { type: null });
  expect(row(id)).toEqual(["regular", food, "provider"]);
  undoBatch(db, batch!);
  expect(row(id)).toEqual(["income", pay, "user"]);
  // The category asked for is held to the type worked out, not the one cleared.
  expect(() =>
    patchTransaction(db, id, { type: null, categoryId: pay }),
  ).toThrow("That category is for income");
  expect(row(id)).toEqual(["income", pay, "user"]);
  applyBulk(db, { ids: [id] }, 1, { type: null });
  expect(row(id)).toEqual(["regular", food, "provider"]);
});

test("a rule's type decides what fits once the person's is cleared", () => {
  const { db, food, savings, add, row } = world();
  const id = add("Broker", FOOD);
  createRule(db, {
    name: "R",
    conditions: { all: [{ field: "merchant", op: "eq", value: "Broker" }] },
    actions: { type: "transfer", categoryId: savings },
  });
  patchTransaction(db, id, { type: "regular", categoryId: food });
  patchTransaction(db, id, { type: null });
  expect(row(id)[0]).toBe("transfer");
  expect(row(id)[1]).not.toBe(food);
});

test("the parts of a split follow the same rule", () => {
  const { db, food, pay, add } = world();
  const id = add("Trattoria", FOOD);
  const split = (second: string | null) =>
    setSplits(db, id, [
      { categoryId: food, amountCents: -1500 },
      { categoryId: second, amountCents: -1000 },
    ]);
  expect(() => split(pay)).toThrow(/for income/);
  split(food);
  const parts = () => getTransaction(db, id).splits.map((s) => s.categoryId);
  const { batch } = patchTransaction(db, id, { type: "income" });
  expect(parts()).toEqual([null, null]);
  undoBatch(db, batch!);
  expect(parts()).toEqual([food, food]);
});

test("a row already at odds can still be edited, and is not confirmed as it is", () => {
  const { db, pay, add, row } = world();
  const id = add("Trattoria", FOOD);
  db.prepare(
    "UPDATE transactions SET category_id=?, category_source='provider' WHERE id=?",
  ).run(pay, id);
  setLearning(db, true);
  db.prepare("INSERT INTO guesses VALUES(?,'income',0.9,?,0.9)").run(id, pay);
  patchTransaction(db, id, { reviewed: true, notes: "mine" });
  expect(row(id)).toEqual(["regular", pay, "provider"]);
  expect(loadLabels(db).categories).toEqual([]);
});

test("answering an own-account question keeps type and category together", () => {
  const { db, food, move, savings, add, row } = world();
  const [a, b, c] = [1, 2, 3].map(() => add("Brokerage", MOVE)) as [
    string,
    string,
    string,
  ];
  expect(() =>
    answerReview(db, a, { choice: "spending", categoryId: savings }),
  ).toThrow(/for transfers/);
  expect(() =>
    answerReview(db, a, { choice: "own-account", categoryId: food }),
  ).toThrow(/for spending/);
  answerReview(db, a, { choice: "spending", categoryId: food });
  expect(row(a)).toEqual(["regular", food, "user"]);
  answerReview(db, b, { choice: "spending" });
  expect(row(b)).toEqual(["regular", null, "none"]);
  answerReview(db, c, { choice: "own-account" });
  expect(row(c)).toEqual(["transfer", move, "provider"]);
});

test("a rule files only rows of its category's type, and can't contradict itself", () => {
  const { db, food, pay, move, add, row } = world();
  const rule = {
    name: "R",
    conditions: {
      all: [{ field: "merchant" as const, op: "eq" as const, value: "Shop" }],
    },
  };
  expect(() =>
    createRule(db, { ...rule, actions: { type: "income", categoryId: food } }),
  ).toThrow(/for spending/);
  const { id } = createRule(db, { ...rule, actions: { categoryId: food } });
  expect(() =>
    updateRule(db, id, { actions: { type: "transfer", categoryId: food } }),
  ).toThrow(/for spending/);
  const spent = add("Shop", null),
    moved = add("Shop", MOVE),
    earned = add("Shop", "INCOME_WAGES", 5000);
  applyRules(db, [spent, moved, earned]);
  retype(db);
  expect([spent, moved, earned].map(row)).toEqual([
    ["regular", food, "rule"],
    ["transfer", move, "provider"],
    ["income", pay, "provider"],
  ]);
  expect(applyRules(db, [spent, moved, earned]).changed).toBe(0);
  // With the type set too, it may file any row it matches.
  updateRule(db, id, { actions: { type: "regular", categoryId: food } });
  applyRules(db, [moved]);
  retype(db);
  expect(row(moved)).toEqual(["regular", food, "rule"]);
});

test("agents are told, and nothing changes", () => {
  const { db, pay, add, row, agent, food } = world();
  const id = add("Trattoria", FOOD);
  const { skipped } = changeTransactions(db, agent, [
    { ids: [id], categoryId: pay },
  ]);
  expect(skipped).toMatchObject([{ id, what: "category" }]);
  expect(
    suggestCategories(db, agent, [
      { transactionId: id, categoryId: pay, reason: "Looks like pay" },
    ]),
  ).toMatchObject({
    suggested: [],
    skipped: [{ why: expect.stringContaining("another type") }],
  });
  expect(row(id)).toEqual(["regular", food, "provider"]);
});

test("categories can't change type under transactions that need them", () => {
  const { db, food, pay, add } = world();
  const id = add("Trattoria", FOOD);
  const income = groupId(db, "Income"),
    foodGroup = groupId(db, "Food");
  expect(() => updateGroup(db, foodGroup, { type: "income" })).toThrow(
    /another type/,
  );
  expect(() => updateCategory(db, food, { groupId: income })).toThrow(
    /another type/,
  );
  expect(() => mergeGroups(db, foodGroup, income)).toThrow(/another type/);
  expect(() => mergeCategories(db, food, pay)).toThrow(/same type/);
  expect(() => deleteCategory(db, food, pay)).toThrow(/same type/);
  // Parts of a split count as well.
  const fun = createGroup(db, { name: "Fun two" });
  expect(fun.type).toBe("regular");
  const games = createCategory(db, { groupId: fun.id, name: "Games" });
  updateGroup(db, fun.id, { type: "transfer" });
  expect(getCategory(db, games.id)!.type).toBe("transfer");
  updateGroup(db, fun.id, { type: "regular" });
  setSplits(db, id, [
    { categoryId: food, amountCents: -1500 },
    { categoryId: games.id, amountCents: -1000 },
  ]);
  expect(() => updateGroup(db, fun.id, { type: "income" })).toThrow(
    /another type/,
  );
  expect(() => updateGroup(db, fun.id, { type: "other" as never })).toThrow(
    /highlighted/,
  );
});

test("guesses come in pairs that go together, and only the pair moves a total", () => {
  const { db, food, pay, move, add, row } = world();
  for (let i = 0; i < 8; i += 1) {
    patchTransaction(db, add("Studio Payroll", null, 90000 + i), {
      type: "income",
      categoryId: pay,
    });
    patchTransaction(db, add("Trattoria", null), { categoryId: food });
    patchTransaction(db, add("Heron Brokerage", null), { type: "transfer" });
  }
  const earned = add("Studio Payroll", null, 90000),
    ate = add("Trattoria", null),
    kept = add("Heron Brokerage", MOVE),
    moved = add("Heron Brokerage", null);
  setLearning(db, true);
  expect(learn(db)).toBe(true);
  const guess = (id: string) =>
    listReview(db, { limit: 100 }).items.find((i) => i.id === id)?.guess;
  expect(guess(earned)).toMatchObject({ type: "income", categoryId: pay });
  expect(guess(ate)).toMatchObject({ type: "regular", categoryId: food });
  expect(guess(moved)).toMatchObject({ type: "transfer", categoryId: null });
  // It still counts as spending, so Pay is offered and not filed.
  expect(row(earned)).toEqual(["regular", null, "none"]);
  expect(row(ate)).toEqual(["regular", food, "provider"]);
  expect(row(moved)).toEqual(["regular", null, "none"]);
  expect(row(kept)).toEqual(["transfer", move, "provider"]);
  // Having no category to guess is not being unsure.
  expect(questionsFirst(db, 10).map((i) => i.id)).toContain(moved);
  const { type, categoryId } = guess(earned)!;
  patchTransaction(db, earned, { type, categoryId, reviewed: true });
  expect(row(earned)).toEqual(["income", pay, "user"]);
});

test("a bank category of another type is not left on a guessed row", () => {
  const { db, food, add, row } = world();
  for (let i = 0; i < 6; i += 1)
    patchTransaction(db, add("Trattoria", FOOD), { categoryId: food });
  const id = add("Trattoria", FOOD);
  // The bank says restaurant; something else made it income.
  db.prepare("UPDATE transactions SET rule_type=NULL WHERE id=?").run(id);
  db.prepare(
    "UPDATE transactions SET plaid_primary='INCOME', plaid_detailed=? WHERE id=?",
  ).run(FOOD, id);
  retype(db);
  setLearning(db, true);
  learn(db);
  expect(row(id)).toEqual(["income", null, "none"]);
  setLearning(db, false);
  learn(db);
  expect(row(id)).toEqual(["income", food, "provider"]);
});

test("an upgrade types the groups by what the bank files there", () => {
  const files = paths();
  const old = start(files, migrations().slice(0, 20));
  // As somebody who made their own, not the starter ones.
  for (const table of [
    "category_provider_keys",
    "group_provider_keys",
    "categories",
    "category_groups",
  ])
    old.db.exec(`DELETE FROM ${table}`);
  const one = (sql: string, ...args: unknown[]) =>
    old.db
      .prepare(sql + " RETURNING id")
      .pluck()
      .get(...args) as string;
  const group = (name: string, ...categories: [string, ...string[]][]) => {
    const id = one("INSERT INTO category_groups(name) VALUES(?)", name);
    for (const [category, ...keys] of categories) {
      const made = one(
        "INSERT INTO categories(name,group_id) VALUES(?,?)",
        category,
        id,
      );
      for (const key of keys)
        one(
          "INSERT INTO category_provider_keys(provider_key,category_id) VALUES(?,?)",
          key,
          made,
        );
    }
    return id;
  };
  group("Money in", ["Pay", "INCOME_WAGES"], ["Gifts"]);
  group(
    "Services",
    ["Card", "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT"],
    ["Fees", "BANK_FEES_ATM_FEES"],
  );
  group("Mine", ["Custom"]);
  const moves = group("Moves", ["Moved", MOVE]);
  one(
    "INSERT INTO group_provider_keys(provider_key,group_id) VALUES('TRANSFER_OUT',?)",
    moves,
  );
  const account = one("INSERT INTO accounts(kind) VALUES('checking')");
  const tx = one(
    "INSERT INTO transactions(account_id,date,amount_cents,merchant) VALUES(?,'2026-03-01',-100,'Shop')",
    account,
  );
  old.db
    .prepare(
      "INSERT INTO guesses SELECT ?,'regular',0.9,id,0.8 FROM categories WHERE name='Custom'",
    )
    .run(tx);
  const sequence = () =>
    old.db.prepare("SELECT seq FROM sync_clock").pluck().get();
  expect(sequence()).toBeGreaterThan(0);
  old.close();
  const { db, close } = start(files);
  try {
    expect(
      listCategoryGroups(db, { limit: 50 }).items.map((g) => [
        g.name,
        g.type,
        g.categories.map((c) => c.name).sort(),
      ]),
    ).toEqual(
      expect.arrayContaining([
        ["Money in", "income", ["Gifts", "Pay"]],
        ["Services", "regular", ["Fees"]],
        ["Mine", "regular", ["Custom"]],
        ["Moves", "transfer", ["Card", "Moved"]],
      ]),
    );
    expect(
      db.prepare("SELECT type,type_confidence FROM guesses").all(),
    ).toEqual([{ type: "regular", type_confidence: 0.9 }]);
    // Guesses still ask for a row to be typed again.
    db.prepare("DELETE FROM guesses").run();
    expect(db.prepare("SELECT count(*) FROM typing_queue").pluck().get()).toBe(
      1,
    );
    expect(() =>
      db.prepare("UPDATE category_groups SET type='other'").run(),
    ).toThrow(/valid_type/);
  } finally {
    close();
  }
});

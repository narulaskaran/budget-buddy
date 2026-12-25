import { expect, test } from "vitest";
import { open, type Db } from "../src/database.ts";
import {
  importSeeds,
  learn,
  readLearning,
  setLearning,
  shouldLearn,
} from "../src/learn.ts";
import { answerReview, listReview, questionsFirst } from "../src/review.ts";
import { applyBulk, patchTransaction, undoBatch } from "../src/transactions.ts";
import { retype } from "../src/typing.ts";
import { setup } from "./helpers.ts";

function household() {
  const { db } = setup();
  const id = (sql: string, ...values: unknown[]) =>
    db
      .prepare(`${sql} RETURNING id`)
      .pluck()
      .get(...values) as string;
  const account = id("INSERT INTO accounts(kind) VALUES('checking')");
  const group = id("INSERT INTO category_groups(name) VALUES('G')");
  const [food, dates, gifts] = ["Food", "Dates", "Gifts"].map((name) =>
    id("INSERT INTO categories(name,group_id) VALUES(?,?)", name, group),
  ) as [string, string, string];
  db.prepare(
    "INSERT INTO category_provider_keys(provider_key,category_id) VALUES('EAT',?)",
  ).run(food);
  const add = (merchant: string, values: Record<string, unknown> = {}) => {
    const row = {
      account_id: account,
      date: "2026-03-01",
      amount_cents: -2500,
      merchant,
      bank_merchant: merchant,
      category_id: food,
      category_source: "provider",
      plaid_primary: "EAT",
      ...values,
    };
    const names = Object.keys(row);
    return id(
      `INSERT INTO transactions(${names}) VALUES(${names.map(() => "?")})`,
      ...Object.values(row),
    );
  };
  const row = (tx: string) =>
    db
      .prepare(
        `SELECT category_id category, category_source source, type, needs_review waiting, reviewed
 FROM transactions WHERE id=?`,
      )
      .get(tx) as {
      category: string | null;
      source: string;
      type: string;
      waiting: number;
      reviewed: number;
    };
  return { db, food, dates, gifts, add, row };
}
const teach = (db: Db) => {
  retype(db);
  setLearning(db, true);
  expect(learn(db)).toBe(true);
};

test("files new rows as the person did, and leaves every choice alone", () => {
  const { db, food, dates, add, row } = household();
  for (let i = 0; i < 5; i += 1)
    add("Trattoria", { category_id: dates, category_source: "user" });
  const own = add("Trattoria", { category_source: "user" });
  const ruled = add("Trattoria", { category_source: "rule" });
  const agents = add("Trattoria", { category_source: "agent" });
  const fresh = add("Trattoria"),
    other = add("Corner Deli");
  retype(db);
  expect(row(fresh)).toMatchObject({ category: food, waiting: 0 });
  teach(db);
  expect(row(fresh)).toEqual({
    category: dates,
    source: "provider",
    type: "regular",
    waiting: 1,
    reviewed: 0,
  });
  expect(row(other)).toMatchObject({ category: food, waiting: 1 });
  expect(row(own)).toMatchObject({
    category: food,
    source: "user",
    waiting: 0,
  });
  expect(row(ruled)).toMatchObject({
    category: food,
    source: "rule",
    waiting: 0,
  });
  expect(row(agents)).toMatchObject({ category: food, source: "agent" });
  expect(readLearning(db)).toMatchObject({ on: true, categoryLabels: 6 });
});

test("confirming makes it the person's own, and undo takes that back", () => {
  const { db, dates, add, row } = household();
  for (let i = 0; i < 5; i += 1)
    add("Trattoria", { category_id: dates, category_source: "user" });
  const one = add("Trattoria"),
    two = add("Trattoria");
  teach(db);
  const { batch } = patchTransaction(db, one, { reviewed: true });
  applyBulk(db, { ids: [two] }, 1, { reviewed: true });
  for (const tx of [one, two])
    expect(row(tx)).toMatchObject({
      category: dates,
      source: "user",
      reviewed: 1,
    });
  expect(shouldLearn(db)).toBe(true);
  learn(db);
  expect(readLearning(db)).toMatchObject({ categoryLabels: 7, unconfirmed: 0 });
  undoBatch(db, batch!);
  learn(db);
  expect(row(one)).toMatchObject({
    source: "provider",
    reviewed: 0,
    waiting: 1,
  });
  expect(readLearning(db)).toMatchObject({ categoryLabels: 6, unconfirmed: 1 });
});

test("confirming saves the category that was seen, whatever is guessed since", () => {
  const { db, food, dates, gifts, add, row } = household();
  const seenGuess = add("Trattoria"),
    seenNone = add("Trattoria"),
    inBulk = add("Trattoria"),
    unseen = add("Trattoria"),
    byAgent = add("Trattoria", {
      category_id: gifts,
      category_source: "agent",
    }),
    byHand = add("Trattoria", { category_id: gifts, category_source: "user" });
  for (let i = 0; i < 5; i += 1)
    add("Trattoria", { category_id: dates, category_source: "user" });
  // The screen still says Food when this files them under Dates.
  teach(db);
  for (const tx of [seenGuess, seenNone, inBulk, unseen])
    expect(row(tx).category).toBe(dates);

  const { batch } = patchTransaction(db, seenGuess, {
    reviewed: true,
    seenCategoryId: food,
  });
  patchTransaction(db, seenNone, { reviewed: true, seenCategoryId: null });
  patchTransaction(db, byAgent, { reviewed: true, seenCategoryId: food });
  patchTransaction(db, byHand, { reviewed: true, seenCategoryId: food });
  applyBulk(db, { ids: [inBulk, unseen] }, 2, { reviewed: true }, undefined, {
    [inBulk]: food,
  });
  const saved = () =>
    [seenGuess, seenNone, inBulk, unseen, byAgent, byHand].map((tx) => {
      const { category, source, reviewed } = row(tx);
      return [category, source, reviewed];
    });
  const expected = [
    [food, "user", 1],
    [null, "none", 1],
    [food, "user", 1],
    [dates, "user", 1],
    [food, "user", 1],
    // Chosen by the person meanwhile, somewhere else.
    [gifts, "user", 1],
  ];
  expect(saved()).toEqual(expected);
  learn(db);
  expect(saved()).toEqual(expected);
  undoBatch(db, batch!);
  expect(row(seenGuess)).toMatchObject({
    category: dates,
    source: "provider",
    reviewed: 0,
  });
  expect(() =>
    patchTransaction(db, seenGuess, { reviewed: true, seenCategoryId: "gone" }),
  ).toThrow("does not exist");
});

test("a guess that a row is a transfer is asked about, and moves nothing", () => {
  const { db, food, add, row } = household();
  for (let i = 0; i < 6; i += 1)
    add("Brokerage", { user_type: "transfer", plaid_primary: null });
  for (let i = 0; i < 6; i += 1)
    add("Corner Deli", { category_source: "user" });
  const moved = add("Brokerage", {
    plaid_primary: null,
    category_id: null,
    category_source: "none",
  });
  retype(db);
  teach(db);
  expect(row(moved)).toMatchObject({
    type: "regular",
    category: null,
    waiting: 1,
  });
  const item = listReview(db, { limit: 50 }).items.find((i) => i.id === moved)!;
  expect(item.guess?.type).toBe("transfer");
  expect(item.question).toBe("own-account-or-spending");
  answerReview(db, moved, { choice: "spending", categoryId: food });
  expect(row(moved)).toMatchObject({
    type: "regular",
    category: food,
    source: "user",
  });
});

test("turning it off puts every unconfirmed row back", () => {
  const { db, food, dates, add, row } = household();
  for (let i = 0; i < 5; i += 1)
    add("Trattoria", { category_id: dates, category_source: "user" });
  const kept = add("Trattoria"),
    left = add("Trattoria"),
    bare = add("Trattoria", {
      plaid_primary: null,
      category_id: null,
      category_source: "none",
    });
  teach(db);
  expect(row(bare).category).toBe(dates);
  patchTransaction(db, kept, { reviewed: true });
  setLearning(db, false);
  expect(shouldLearn(db)).toBe(true);
  learn(db);
  expect(row(kept)).toMatchObject({ category: dates, source: "user" });
  expect(row(left)).toMatchObject({
    category: food,
    source: "provider",
    waiting: 0,
  });
  expect(row(bare)).toMatchObject({
    category: null,
    source: "none",
    waiting: 0,
  });
  expect(readLearning(db).unconfirmed).toBe(0);
  add("Another");
  expect(shouldLearn(db)).toBe(false);
});

test("does nothing until it is turned on, and learns once for each change", () => {
  const { db, add, food, dates } = household();
  const tx = add("Trattoria");
  expect(shouldLearn(db)).toBe(false);
  teach(db);
  expect(shouldLearn(db)).toBe(false);
  patchTransaction(db, tx, { categoryId: dates });
  expect(shouldLearn(db)).toBe(true);
  learn(db);
  expect(shouldLearn(db)).toBe(false);
  expect(food).not.toBe(dates);
});

test("stores nothing if a choice was made while it was learning", () => {
  const { db, dates, add, row } = household();
  for (let i = 0; i < 5; i += 1)
    add("Trattoria", { category_id: dates, category_source: "user" });
  const tx = add("Trattoria");
  setLearning(db, true);
  const other = open(db.name);
  try {
    // The person files a row between the reading and the writing.
    let done = false;
    const meanwhile = new Proxy(db, {
      get(target, key) {
        if (key === "transaction" && done) {
          done = false;
          patchTransaction(other, tx, { merchant: "Mine" });
        }
        if (key === "transaction") done = true;
        const value = Reflect.get(target, key) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    expect(learn(meanwhile)).toBe(false);
    expect(readLearning(db).unconfirmed).toBe(0);
    expect(row(tx).source).toBe("provider");
    expect(learn(db)).toBe(true);
    expect(row(tx).category).toBe(dates);
  } finally {
    other.close();
  }
});

test("seeds teach where the bank says nothing, and unknown ones are skipped", () => {
  const { db, gifts, add, row } = household();
  const bare = {
    plaid_primary: null,
    category_id: null,
    category_source: "none",
  };
  const rows = [1, 2, 3, 4, 5, 6, 7, 8].map(() => add("Paper Crane", bare));
  const seed = (id: string, categoryId = gifts) => ({
    id,
    type: "regular" as const,
    typeConfidence: 1,
    categoryId,
    categoryConfidence: 1,
  });
  const seeds = [
    ...rows.map((id) => seed(id)),
    seed("gone"),
    seed(rows[0]!, "gone"),
  ];
  expect(importSeeds(db, seeds)).toBe(8);
  expect(importSeeds(db, seeds)).toBe(8);
  teach(db);
  const guess = db
    .prepare("SELECT category_id FROM guesses WHERE transaction_id=?")
    .pluck()
    .get(rows[0]);
  expect(guess).toBe(gifts);
  expect(row(rows[0]!).waiting).toBe(1);
});

test("the queue leads with questions, then the least sure", () => {
  const { db, dates, add } = household();
  for (let i = 0; i < 8; i += 1)
    add("Trattoria", { category_id: dates, category_source: "user" });
  const sure = add("Trattoria", { date: "2026-03-09" });
  const unsure = add("Zola", {
    plaid_primary: null,
    category_id: null,
    category_source: "none",
  });
  const asked = add("Somewhere", {
    plaid_primary: "TRANSFER_OUT",
    category_id: null,
    category_source: "none",
    date: "2026-01-01",
  });
  teach(db);
  expect(questionsFirst(db, 8).map((i) => i.id)).toEqual([asked, unsure, sure]);
});

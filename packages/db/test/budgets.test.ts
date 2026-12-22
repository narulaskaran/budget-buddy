// Month summary from the database equals the domain, on fixtures and random
// ledgers. Also covers starter categories, merge, undo and budgets.
import assert from "node:assert/strict";
import { test } from "vitest";
import { monthSummary } from "@budget-buddy/domain";
import {
  ruleScenarios,
  specScenarios,
  typeScenarios,
} from "@budget-buddy/domain/fixtures";
import { facts as randomFacts } from "../../domain/test/generate.ts";
import { forAllSeeds } from "../../domain/test/random.ts";
import { undo } from "../src/audit.ts";
import {
  budgetSuggestions,
  readBudgets,
  readMonthSummary,
  setBudget,
  setRollover,
} from "../src/budgets.ts";
import {
  createCategory,
  createGroup,
  deleteCategory,
  mergeCategories,
} from "../src/catalog.ts";
import {
  categoryForPlaid,
  seedStarterCategories,
  STARTER_GROUPS,
} from "../src/starter.ts";
import { loadFacts } from "../src/facts.ts";
import { retype } from "../src/typing.ts";
import { setup, withDb } from "./helpers.ts";
import { loadFull, mapSummary } from "./load-facts.ts";

const scenarios = [...specScenarios, ...typeScenarios, ...ruleScenarios];

function moneyFields(summary: ReturnType<typeof monthSummary>) {
  const { categories: _categories, foreignAccountIds, ...rest } = summary;
  return { ...rest, foreignAccountIds };
}

test("a new database starts with the starter categories and Plaid maps", () => {
  const { db } = setup();
  const groups = db
    .prepare(
      "SELECT name, emoji, colour FROM category_groups WHERE deleted_at IS NULL ORDER BY position",
    )
    .all() as { name: string; emoji: string; colour: string }[];
  assert.equal(groups.length, STARTER_GROUPS.length);
  assert.deepEqual(
    groups.map((g) => g.name),
    STARTER_GROUPS.map((g) => g.name),
  );
  for (const group of groups) {
    assert.ok(group.emoji);
    assert.match(group.colour, /^#[0-9A-Fa-f]{6}$/);
  }
  assert.equal(categoryForPlaid(db, "FOOD_AND_DRINK_GROCERIES") !== null, true);
  assert.equal(categoryForPlaid(db, "NOT_A_PLAID_CATEGORY"), null);
  assert.equal(categoryForPlaid(db, null), null);
  const groceries = db
    .prepare("SELECT id FROM categories WHERE name='Groceries'")
    .pluck()
    .get() as string;
  db.prepare("UPDATE categories SET deleted_at=? WHERE id=?").run(
    "2026-01-01",
    groceries,
  );
  assert.equal(seedStarterCategories(db), false);
  assert.equal(
    db
      .prepare("SELECT deleted_at FROM categories WHERE id=?")
      .pluck()
      .get(groceries),
    "2026-01-01",
  );
});

test.each(scenarios.map((s) => [s.name, s] as const))(
  "fixture %s month summary equals the domain",
  (_name, scenario) => {
    for (const step of scenario.steps) {
      withDb((db) => {
        const id = loadFull(db, step.facts);
        retype(db);
        const month = step.expected.monthOf ?? step.asOf.slice(0, 7);
        const got = readMonthSummary(db, month, step.asOf);
        const want = monthSummary(step.facts, { asOf: step.asOf, month });
        const aliases = step.facts.categories.map((c) => c.id);
        const mapped = mapSummary(got, id, aliases);
        assert.deepEqual(moneyFields(mapped), moneyFields(want));
        assert.deepEqual(
          [...mapped.categories].sort((a, b) =>
            a.categoryId < b.categoryId ? -1 : 1,
          ),
          [...want.categories].sort((a, b) =>
            a.categoryId < b.categoryId ? -1 : 1,
          ),
        );
        for (const [key, value] of Object.entries(step.expected.month ?? {}))
          assert.deepEqual(
            (got as unknown as Record<string, unknown>)[key],
            value,
            `${step.label}: ${key}`,
          );
        if (step.expected.effectiveCents)
          for (const [alias, cents] of Object.entries(
            step.expected.effectiveCents,
          )) {
            const row = got.categories.find((c) => c.categoryId === id(alias));
            assert.equal(row?.effectiveCents, cents, alias);
          }
      });
    }
  },
);

test("random ledgers give the domain month summary", () => {
  forAllSeeds((r) => {
    withDb((db) => {
      const facts = randomFacts(r);
      loadFull(db, facts);
      retype(db);
      for (const month of ["2026-01", "2026-02", "2026-03", "2026-04"]) {
        const got = readMonthSummary(db, month, "2026-03-10");
        const want = monthSummary(loadFacts(db), {
          asOf: "2026-03-10",
          month,
        });
        assert.deepEqual(got, want);
      }
    });
  }, 20);
});

test("from now on, this month only, rollover and budgeting off", () => {
  const { db } = setup();
  const group = createGroup(db, { name: "Household" });
  const food = createCategory(db, { groupId: group.id, name: "Market" });
  setBudget(db, food.id, {
    month: "2026-01",
    amountCents: 60000,
    scope: "from-now-on",
  });
  setBudget(db, food.id, {
    month: "2026-03",
    amountCents: 40000,
    scope: "this-month",
  });
  setRollover(db, food.id, { mode: "on", month: "2026-01" }, "2026-03-10");
  let march = readMonthSummary(db, "2026-03", "2026-03-10");
  const row = () => march.categories.find((c) => c.categoryId === food.id)!;
  assert.equal(row().budgetCents, 40000);
  setRollover(db, food.id, { mode: "reset", month: "2026-03" }, "2026-03-10");
  march = readMonthSummary(db, "2026-03", "2026-03-10");
  assert.equal(row().rolloverInCents, 0);
  setRollover(db, food.id, { mode: "off" }, "2026-03-10");
  march = readMonthSummary(db, "2026-03", "2026-03-10");
  assert.equal(row().rolloverInCents, 0);
  db.prepare("UPDATE settings SET budgeting_off=1").run();
  march = readMonthSummary(db, "2026-03", "2026-03-10");
  assert.equal(march.mode, "no-budget");
  assert.equal(march.freeToSpendCents, null);
  const kept = db
    .prepare(
      "SELECT amount_cents FROM budget_baselines WHERE category_id=? AND deleted_at IS NULL",
    )
    .pluck()
    .get(food.id);
  assert.equal(kept, 60000);
});

test("merging categories moves dependents, adds budgets and undoes", () => {
  const { db } = setup();
  const group = createGroup(db, { name: "Household" });
  const source = createCategory(db, { groupId: group.id, name: "Cafes" });
  const target = createCategory(db, { groupId: group.id, name: "Dining out" });
  const account = db
    .prepare("INSERT INTO accounts(kind) VALUES('checking') RETURNING id")
    .pluck()
    .get() as string;
  const tx = db
    .prepare(
      "INSERT INTO transactions(account_id,date,amount_cents,merchant,category_id) VALUES(?,'2026-03-02',-1200,'Corner Cafe',?) RETURNING id",
    )
    .pluck()
    .get(account, source.id) as string;
  db.prepare(
    "INSERT INTO transaction_splits(transaction_id,category_id,amount_cents) VALUES(?,?,?)",
  ).run(tx, source.id, -1200);
  db.prepare(
    "INSERT INTO rules(name,priority,conditions,actions) VALUES('cafe',1,?,?)",
  ).run("{}", JSON.stringify({ categoryId: source.id }));
  db.prepare("INSERT INTO recurrings(name,category_id) VALUES('coffee',?)").run(
    source.id,
  );
  db.prepare(
    "INSERT INTO category_provider_keys(provider_key,category_id) VALUES('CUSTOM_CAFE',?)",
  ).run(source.id);
  setBudget(db, source.id, {
    month: "2026-03",
    amountCents: 2000,
    scope: "from-now-on",
  });
  setBudget(db, target.id, {
    month: "2026-03",
    amountCents: 3000,
    scope: "from-now-on",
  });
  retype(db);
  const batch = mergeCategories(db, source.id, target.id);
  void batch;
  assert.equal(
    db
      .prepare("SELECT category_id FROM transactions WHERE id=?")
      .pluck()
      .get(tx),
    target.id,
  );
  assert.equal(
    db
      .prepare(
        "SELECT category_id FROM transaction_splits WHERE transaction_id=?",
      )
      .pluck()
      .get(tx),
    target.id,
  );
  assert.match(
    String(
      db.prepare("SELECT actions FROM rules WHERE name='cafe'").pluck().get(),
    ),
    new RegExp(target.id),
  );
  assert.equal(
    db
      .prepare("SELECT category_id FROM recurrings WHERE name='coffee'")
      .pluck()
      .get(),
    target.id,
  );
  assert.equal(
    db
      .prepare(
        "SELECT category_id FROM category_provider_keys WHERE provider_key='CUSTOM_CAFE'",
      )
      .pluck()
      .get(),
    target.id,
  );
  assert.equal(
    db
      .prepare(
        "SELECT amount_cents FROM budget_baselines WHERE category_id=? AND deleted_at IS NULL",
      )
      .pluck()
      .get(target.id),
    5000,
  );
  const mergeBatch = db
    .prepare("SELECT id FROM audit_batches ORDER BY created_at DESC, id DESC")
    .pluck()
    .get() as string;
  undo(db, { actor: "user" }, mergeBatch);
  assert.equal(
    db
      .prepare("SELECT category_id FROM transactions WHERE id=?")
      .pluck()
      .get(tx),
    source.id,
  );
  assert.equal(
    db
      .prepare(
        "SELECT amount_cents FROM budget_baselines WHERE category_id=? AND from_month='2026-03' AND deleted_at IS NULL",
      )
      .pluck()
      .get(source.id),
    2000,
  );
  assert.equal(
    db
      .prepare(
        "SELECT amount_cents FROM budget_baselines WHERE category_id=? AND from_month='2026-03' AND deleted_at IS NULL",
      )
      .pluck()
      .get(target.id),
    3000,
  );
});

test("month summary cache follows later spending", () => {
  const { db } = setup();
  const group = createGroup(db, { name: "Household" });
  const food = createCategory(db, { groupId: group.id, name: "Market" });
  setBudget(db, food.id, {
    month: "2026-03",
    amountCents: 10000,
    scope: "from-now-on",
  });
  const before = readMonthSummary(db, "2026-03", "2026-03-10");
  const account = db
    .prepare("INSERT INTO accounts(kind) VALUES('checking') RETURNING id")
    .pluck()
    .get() as string;
  db.prepare(
    "INSERT INTO transactions(account_id,date,amount_cents,merchant,category_id) VALUES(?,'2026-03-04',-2500,'Maple Market',?)",
  ).run(account, food.id);
  retype(db);
  const after = readMonthSummary(db, "2026-03", "2026-03-10");
  const spent = (summary: typeof before) =>
    summary.categories.find((c) => c.categoryId === food.id)!.netSpendCents;
  assert.equal(spent(after), spent(before) + 2500);
});

test("merging adds this-month overrides and keeps the earlier rollover", () => {
  const { db } = setup();
  const group = createGroup(db, { name: "Household" });
  const source = createCategory(db, { groupId: group.id, name: "Cafes" });
  const target = createCategory(db, { groupId: group.id, name: "Dining out" });
  setBudget(db, source.id, {
    month: "2026-03",
    amountCents: 1500,
    scope: "this-month",
  });
  setBudget(db, target.id, {
    month: "2026-03",
    amountCents: 2500,
    scope: "this-month",
  });
  setRollover(db, source.id, { mode: "on", month: "2026-01" }, "2026-03-10");
  setRollover(db, target.id, { mode: "on", month: "2026-03" }, "2026-03-10");
  mergeCategories(db, source.id, target.id);
  const march = readBudgets(db, "2026-03").items.find(
    (row) => row.categoryId === target.id,
  )!;
  assert.equal(march.overrideCents, 4000);
  assert.equal(march.rolloverStartMonth, "2026-01");
});

test("copy-forward averages the last complete months and is not applied", () => {
  const { db } = setup();
  db.prepare("UPDATE settings SET history_start_date='2026-01-01'").run();
  const group = createGroup(db, { name: "Household" });
  const food = createCategory(db, { groupId: group.id, name: "Market" });
  const account = db
    .prepare("INSERT INTO accounts(kind) VALUES('checking') RETURNING id")
    .pluck()
    .get() as string;
  for (const [date, cents] of [
    ["2026-01-05", -1000],
    ["2026-02-05", -2000],
    ["2026-03-05", -4000],
  ] as const)
    db.prepare(
      "INSERT INTO transactions(account_id,date,amount_cents,merchant,category_id) VALUES(?,?,?,'Maple Market',?)",
    ).run(account, date, cents, food.id);
  retype(db);
  const suggestion = budgetSuggestions(db, "2026-04", "2026-04-10");
  assert.deepEqual(suggestion.months, ["2026-01", "2026-02", "2026-03"]);
  assert.equal(suggestion.applied, false);
  assert.equal(
    suggestion.items.find((row) => row.categoryId === food.id)?.amountCents,
    2333,
  );
  assert.equal(
    db
      .prepare(
        "SELECT count(*) FROM budget_baselines WHERE category_id=? AND deleted_at IS NULL",
      )
      .pluck()
      .get(food.id),
    0,
  );
});

test("impossible months and fractional cents are refused", () => {
  const { db } = setup();
  const group = createGroup(db, { name: "Household" });
  const food = createCategory(db, { groupId: group.id, name: "Market" });
  assert.throws(
    () =>
      setBudget(db, food.id, {
        month: "2026-13",
        amountCents: 100,
        scope: "from-now-on",
      }),
    (error: unknown) =>
      error instanceof Error &&
      "fields" in error &&
      Boolean((error as { fields?: { month?: string } }).fields?.month),
  );
  assert.throws(
    () =>
      setBudget(db, food.id, {
        month: "2026-03",
        amountCents: 10.5,
        scope: "this-month",
      }),
    (error: unknown) =>
      error instanceof Error &&
      "fields" in error &&
      Boolean(
        (error as { fields?: { amountCents?: string } }).fields?.amountCents,
      ),
  );
});

test("a category in use cannot be deleted without a destination", () => {
  const { db } = setup();
  const group = createGroup(db, { name: "Household" });
  const source = createCategory(db, { groupId: group.id, name: "Cafes" });
  const target = createCategory(db, { groupId: group.id, name: "Dining out" });
  const account = db
    .prepare("INSERT INTO accounts(kind) VALUES('checking') RETURNING id")
    .pluck()
    .get() as string;
  db.prepare(
    "INSERT INTO transactions(account_id,date,amount_cents,merchant,category_id) VALUES(?,'2026-03-02',-1200,'Corner Cafe',?)",
  ).run(account, source.id);
  assert.throws(() => deleteCategory(db, source.id, undefined), /where/);
  deleteCategory(db, source.id, target.id);
  assert.equal(
    db.prepare("SELECT category_id FROM transactions").pluck().get(),
    target.id,
  );
});

// The engine against the other places that add up money, on the fixtures and
// on random ledgers.
import assert from "node:assert/strict";
import { readBudgets, setAverage } from "../src/budgets.ts";
import { expect, test } from "vitest";
import {
  ruleScenarios,
  specScenarios,
  typeScenarios,
} from "@budget-buddy/domain/fixtures";
import { facts as randomFacts } from "../../domain/test/generate.ts";
import { forAllSeeds, type Random } from "../../domain/test/random.ts";
import {
  DIMENSIONS,
  analyze,
  type CashFlow,
  type Group,
  type Overview,
  type QueryResult,
  type Unusual,
} from "../src/analytics.ts";
import type { Db } from "../src/database.ts";
import { FilterError, parseFilter } from "../src/filters.ts";
import { categoryTotals, unansweredTotals } from "../src/ledger.ts";
import { listReview } from "../src/review.ts";
import { summarizeMonth } from "../src/summary.ts";
import { transactionTotals } from "../src/transactions.ts";
import { retype } from "../src/typing.ts";
import { withDb } from "./helpers.ts";
import { load } from "./ledger-helpers.ts";

const TODAY = "2026-03-10";
type Ask = Record<string, unknown>;
const range = { from: "2026-01-01", to: "2026-03-31" };
const query = (db: Db, ask: Ask) =>
  analyze(
    db,
    { kind: "query", measure: "spending", range, ...ask },
    TODAY,
  ) as QueryResult;
const flow = (db: Db, ask: Ask = {}) =>
  analyze(db, { kind: "cash-flow", range, ...ask }, TODAY) as CashFlow;
const sumOf = (groups: Group[]) => groups.reduce((n, g) => n + g.value, 0);
const lastDay = (month: string) =>
  `${month}-${month.endsWith("02") ? 28 : month.endsWith("04") ? 30 : 31}`;

const ids = (db: Db, table: string) =>
  db.prepare(`SELECT id FROM ${table} ORDER BY id`).pluck().all() as string[];

function addTags(db: Db, r: Random) {
  const tags = ["trip", "work"].map(
    (name) =>
      db
        .prepare("INSERT INTO tags(name) VALUES(?) RETURNING id")
        .pluck()
        .get(name) as string,
  );
  const insert = db.prepare(
    "INSERT INTO transaction_tags(transaction_id,tag_id) VALUES(?,?)",
  );
  for (const id of ids(db, "transactions"))
    for (const tag of tags) if (r.chance(0.3)) insert.run(id, tag);
  return tags;
}

function check(db: Db, r: Random) {
  const tags = addTags(db, r);
  const categories = ids(db, "categories");
  const filters: Ask = r.pick<Ask>([
    {},
    { categories: [r.pick(categories)] },
    { notCategories: [r.pick(categories), null] },
    { tags: [r.pick(tags)] },
    { notTags: [r.pick(tags)] },
    { types: ["regular"] },
    { minAmountCents: 0 },
    { uncategorized: false },
  ]);
  const date = r.pick(["cash", "budget"]);
  const month = r.pick(["2026-01", "2026-02", "2026-03", "2026-05"]);
  const window = r.pick([
    { from: `${month}-01`, to: lastDay(month) },
    range,
    { from: "2026-01-05", to: "2026-03-07" },
  ]);
  const base: Ask = { date, range: window, filters };
  const totals = transactionTotals(
    db,
    parseFilter({ ...filters, date, ...window }),
  );

  const spending = query(db, base);
  assert.equal(spending.total, totals.netSpendCents, "spending");
  const everything = query(db, {
    ...base,
    measure: "count",
    includeExcluded: true,
  });
  assert.equal(
    everything.total + everything.foreignCount,
    totals.count,
    "count",
  );

  // Cash flow says the same as the queries.
  const cash = flow(db, base);
  const income = query(db, { ...base, measure: "income" });
  assert.equal(cash.spendingCents, spending.total);
  assert.equal(cash.incomeCents, income.total);
  assert.equal(cash.leftCents, income.total - spending.total);
  assert.equal(query(db, { ...base, measure: "net" }).total, cash.leftCents);
  balanced(cash);

  const byCategory = query(db, { ...base, groupBy: ["category"] });
  for (const node of cash.nodes.filter((n) => n.kind === "category")) {
    const group = byCategory.groups.find((g) => g.key === node.key)!;
    assert.equal(node.cents, Math.abs(group.value));
  }

  for (const measure of ["spending", "count", "net"]) {
    const ask = { ...base, measure };
    const whole = query(db, ask).total;
    for (const dimension of DIMENSIONS) {
      const result = query(db, { ...ask, groupBy: [dimension] });
      assert.equal(result.total, whole);
      assert.equal(result.rowsCountTwice, dimension === "tag");
      // A split or spread transaction is counted in each of its groups.
      const once =
        measure !== "count" && dimension !== "tag"
          ? true
          : ["merchant", "account", "type"].includes(dimension);
      if (once) assert.equal(sumOf(result.groups), whole, dimension);
      // A group's value is the whole query narrowed to that group.
      const narrow = {
        category: "categories",
        tag: "tags",
        account: "accounts",
      }[dimension as "category"];
      if (!narrow || narrow in filters) continue;
      if (narrow === "categories" && !noCategoryFilter(filters)) continue;
      for (const group of result.groups) {
        if (dimension === "tag" && group.key === null) continue;
        const only = { ...filters, [narrow]: [group.key] };
        assert.equal(
          group.value,
          query(db, { ...ask, filters: only }).total,
          `${dimension} ${group.label}`,
        );
      }
    }
    // Two groupings: each inner group is the narrowed query too.
    const two = query(db, { ...ask, groupBy: ["account", "category"] });
    for (const outer of two.groups)
      assert.equal(
        outer.value,
        query(db, { ...ask, filters: { ...filters, accounts: [outer.key] } })
          .total,
      );
    const byMonth = query(db, { ...ask, groupBy: ["month", "tag"] });
    for (const m of byMonth.groups) {
      const only = query(db, {
        ...ask,
        range: {
          from: max(`${m.key}-01`, window.from),
          to: min(lastDay(m.key!), window.to),
        },
      });
      assert.equal(m.value, only.total, `month ${m.key}`);
    }
  }

  // The first keys, then the rest once each.
  for (const measure of ["spending", "count"]) {
    const ask = { ...base, measure, groupBy: ["category", "month"] };
    const all = query(db, ask);
    const top = query(db, { ...ask, limit: 1 });
    assert.equal(top.total, all.total);
    if (all.groups.length < 2) continue;
    assert.deepEqual(top.groups[0], all.groups[0]);
    const other = top.groups[1]!;
    assert.equal(other.other, true);
    if (noCategoryFilter(filters))
      assert.equal(
        other.value,
        query(db, {
          ...base,
          measure,
          filters: { ...filters, notCategories: [top.groups[0]!.key] },
        }).total,
      );
  }

  // Cash flow compares with the cash flow of that earlier range.
  for (const compare of ["previous-period", "last-year"]) {
    const { previous } = flow(db, { ...base, compare });
    const then = flow(db, { ...base, range: previous!.range });
    assert.deepEqual(
      [previous!.incomeCents, previous!.spendingCents],
      [then.incomeCents, then.spendingCents],
    );
  }

  // What is compared with is the same query over the earlier range.
  for (const compare of ["previous-period", "last-year"]) {
    const by = r.pick(["category", "month", "week", "day", "tag"]);
    const now = query(db, { ...base, compare, groupBy: [by] });
    const then = query(db, { ...base, range: now.previousRange });
    assert.equal(now.previousTotal, then.total, `${compare} ${by}`);
    if (by !== "tag")
      assert.equal(
        now.groups.reduce((n, g) => n + g.previous!, 0),
        then.total,
        `${compare} by ${by}`,
      );
  }

  // Against the month summary and the category totals behind the budgets.
  for (const m of ["2026-01", "2026-02", "2026-03", "2026-04"]) {
    const whole = { range: { from: `${m}-01`, to: lastDay(m) } };
    const result = query(db, { ...whole, groupBy: ["category"] });
    assert.equal(
      result.total,
      summarizeMonth(db, { asOf: TODAY, month: m }).netSpendCents,
    );
    assert.deepEqual(
      new Map(
        result.groups.filter((g) => g.value).map((g) => [g.key, g.value]),
      ),
      new Map([...categoryTotals(db, m)].filter(([, cents]) => cents)),
    );
  }

  const average = query(db, { ...base, range, measure: "average" });
  assert.equal(
    average.total,
    Math.floor(query(db, { ...base, range }).total / 3),
  );

  const all = flow(db, { range: { from: "1900-01-01", to: "2999-12-31" } });
  assert.deepEqual(all.unpaired, unansweredTotals(db));
}

const noCategoryFilter = (filters: Ask) =>
  !["categories", "notCategories", "uncategorized"].some((k) => k in filters);
const max = (a: string, b: string) => (a > b ? a : b);
const min = (a: string, b: string) => (a < b ? a : b);

function balanced(cash: CashFlow) {
  const nodes = new Set(cash.nodes.map((n) => n.id));
  assert.equal(nodes.size, cash.nodes.length);
  for (const node of cash.nodes) {
    const sum = (end: "source" | "target") =>
      cash.links
        .filter((l) => l[end] === node.id)
        .reduce((n, l) => n + l.cents, 0);
    const [into, out] = [sum("target"), sum("source")];
    if (into && out) assert.equal(into, out, node.id);
    assert.equal(Math.max(into, out), node.cents, node.id);
  }
  for (const link of cash.links) {
    assert.ok(link.cents > 0);
    assert.ok(nodes.has(link.source) && nodes.has(link.target));
  }
}

test("random ledgers: queries, totals, summary and cash flow agree", () => {
  forAllSeeds((r) => {
    withDb((db) => {
      const f = randomFacts(r);
      load(db, f);
      retype(db);
      check(db, r);
    });
  }, 40);
}, 120_000);

test("every fixture: the engine and the month summary agree", () => {
  for (const scenario of [...specScenarios, ...ruleScenarios, ...typeScenarios])
    for (const step of scenario.steps)
      withDb((db) => {
        load(db, step.facts);
        retype(db);
        const month = step.asOf.slice(0, 7);
        const window = { from: `${month}-01`, to: lastDay(month) };
        const summary = summarizeMonth(db, { asOf: step.asOf, month });
        const result = analyze(
          db,
          { kind: "query", measure: "spending", range: window },
          step.asOf,
        ) as QueryResult;
        assert.equal(result.total, summary.netSpendCents, scenario.name);
        const cash = analyze(
          db,
          { kind: "cash-flow", range: window, date: "budget" },
          step.asOf,
        ) as CashFlow;
        assert.equal(cash.spendingCents, summary.netSpendCents);
        balanced(cash);
        const overview = analyze(
          db,
          { kind: "overview" },
          step.asOf,
        ) as Overview;
        assert.deepEqual(
          overview.summary,
          summarizeMonth(db, { asOf: step.asOf }),
        );
      });
});

/** Two accounts, three categories and a way to add a transaction. */
function small(db: Db) {
  const one = (sql: string, ...args: unknown[]) =>
    db
      .prepare(sql + " RETURNING id")
      .pluck()
      .get(...args) as string;
  const checking = one(
    "INSERT INTO accounts(kind,name) VALUES('checking','Main')",
  );
  const euro = one("INSERT INTO accounts(kind,currency) VALUES('cash','EUR')");
  const group = one("INSERT INTO category_groups(name) VALUES('Living')");
  const [food, fun, pay] = ["Food", "Fun", "Pay"].map((name) =>
    one("INSERT INTO categories(name,group_id) VALUES(?,?)", name, group),
  ) as [string, string, string];
  const add = (
    day: string,
    cents: number,
    merchant: string,
    category: string | null = food,
    account = checking,
    plaid: string | null = null,
  ) =>
    one(
      `INSERT INTO transactions(account_id,date,amount_cents,merchant,category_id,plaid_primary)
 VALUES(?,?,?,?,?,?)`,
      account,
      day,
      cents,
      merchant,
      category,
      plaid,
    );
  return { one, add, checking, euro, group, food, fun, pay };
}

test("cash flow with a refunding category, a shortfall and an unpaired transfer", () => {
  withDb((db) => {
    const { add, fun, pay, checking, euro } = small(db);
    add("2026-02-03", -9000, "Market");
    add("2026-02-04", 2000, "Arcade", fun);
    add("2026-02-05", 3000, "Job", pay, checking, "INCOME");
    add("2026-02-06", -7000, "Friend", null, checking, "TRANSFER_OUT");
    add("2026-02-07", -100, "Kiosk", fun, euro);
    retype(db);
    const cash = flow(db);
    expect(cash).toMatchObject({
      incomeCents: 3000,
      spendingCents: 7000,
      leftCents: -4000,
      unpaired: { outCents: 7000, inCents: 0 },
      foreignCount: 1,
    });
    balanced(cash);
    expect(cash.nodes.map((n) => [n.kind, n.label, n.cents]).sort()).toEqual([
      ["category", "Food", 9000],
      ["category", "Fun", 2000],
      ["group", "Living", 9000],
      ["income", "Pay", 3000],
      ["shortfall", "From savings", 4000],
      ["total", "Money in", 7000],
    ]);
  });
});

test("empty months are zero, tags count twice, and averages skip the future", () => {
  withDb((db) => {
    const { add, one } = small(db);
    const id = add("2026-01-15", -900, "Market");
    for (const name of ["a", "b"])
      db.prepare(
        "INSERT INTO transaction_tags(transaction_id,tag_id) VALUES(?,?)",
      ).run(id, one("INSERT INTO tags(name) VALUES(?)", name));
    retype(db);
    expect(
      query(db, { groupBy: ["month"] }).groups.map((g) => [g.key, g.value]),
    ).toEqual([
      ["2026-01", 900],
      ["2026-02", 0],
      ["2026-03", 0],
    ]);
    const tagged = query(db, { groupBy: ["tag"] });
    expect(tagged.total).toBe(900);
    expect(tagged.groups.map((g) => g.value)).toEqual([900, 900]);
    expect(tagged.rowsCountTwice).toBe(true);
    const year = query(db, {
      measure: "average",
      range: { last: 1, unit: "year" },
    });
    expect(year.range).toEqual({ from: "2026-01-01", to: "2026-03-31" });
    expect(year.total).toBe(300);
  });
});

test("relative ranges and the ranges they are compared with", () => {
  withDb((db) => {
    const at = (last: number, unit: string, compare = "previous-period") => {
      const result = query(db, { range: { last, unit }, compare });
      return [result.range, result.previousRange];
    };
    const r = (from: string, to: string) => ({ from, to });
    expect(at(3, "month")).toEqual([
      r("2026-01-01", "2026-03-31"),
      r("2025-10-01", "2025-12-31"),
    ]);
    // A month so far meets the same days of the month before.
    const soFar = query(db, {
      range: r("2026-03-01", "2026-03-18"),
      compare: "previous-period",
    });
    expect(soFar.previousRange).toEqual(r("2026-02-01", "2026-02-18"));
    const year = query(db, {
      range: r("2025-04-01", "2026-03-30"),
      compare: "previous-period",
    });
    expect(year.previousRange).toEqual(r("2024-04-01", "2025-03-30"));
    expect(at(1, "month", "last-year")).toEqual([
      r("2026-03-01", "2026-03-31"),
      r("2025-03-01", "2025-03-31"),
    ]);
    expect(at(2, "week")).toEqual([
      r("2026-03-02", "2026-03-15"),
      r("2026-02-16", "2026-03-01"),
    ]);
    expect(at(10, "day")).toEqual([
      r("2026-03-01", "2026-03-10"),
      r("2026-02-19", "2026-02-28"),
    ]);
    expect(at(1, "year")).toEqual([
      r("2026-01-01", "2026-12-31"),
      r("2025-01-01", "2025-12-31"),
    ]);
  });
});

test("bad requests name the field and nothing from them reaches the SQL", () => {
  withDb((db) => {
    const field = (ask: unknown) => {
      try {
        analyze(db, ask, TODAY);
      } catch (error) {
        if (error instanceof FilterError) return error.field;
        throw error;
      }
      return "accepted";
    };
    const ask = (more: Ask) =>
      field({ kind: "query", measure: "spending", range, ...more });
    expect(field({ kind: "sql" })).toBe("kind");
    expect(field({ kind: "overview", month: "2026-01" })).toBe("month");
    expect(ask({ measure: "amount_cents" })).toBe("measure");
    expect(ask({ groupBy: ["1; DROP TABLE tags"] })).toBe("groupBy");
    expect(ask({ groupBy: ["tag", "tag"] })).toBe("groupBy");
    expect(ask({ groupBy: ["tag", "day", "type"] })).toBe("groupBy");
    expect(ask({ measure: "average", groupBy: ["day"] })).toBe("groupBy");
    expect(ask({ date: "cash_date" })).toBe("date");
    expect(ask({ range: { from: "2026-02-30", to: "2026-03-01" } })).toBe(
      "range.from",
    );
    expect(ask({ range: { from: "2026-03-02", to: "2026-03-01" } })).toBe(
      "range.from",
    );
    expect(ask({ range: { last: 1.5, unit: "month" } })).toBe("range.last");
    expect(ask({ range: { last: 1, unit: "quarter" } })).toBe("range.unit");
    expect(
      ask({
        range: { from: "1900-01-01", to: "2026-01-01" },
        groupBy: ["day"],
      }),
    ).toBe("groupBy");
    expect(ask({ filters: { from: "2026-01-01" } })).toBe("filters");
    expect(ask({ filters: "bogus=1" })).toBe("bogus");
    expect(ask({ limit: 3 })).toBe("limit");
    expect(ask({ limit: 0, groupBy: ["tag"] })).toBe("limit");
    expect(ask({ sort: "value" })).toBe("sort");
    expect(ask({ includeExcluded: "yes" })).toBe("includeExcluded");
    expect(
      ask({ compare: "last-year", range: { last: 2, unit: "year" } }),
    ).toBe("compare");
    // A merchant that looks like SQL is only ever a value.
    expect(ask({ filters: { search: "x' OR 1=1 --" } })).toBe("accepted");
  });
});

test("Overview: pace, review count, budgets under pressure and bills", () => {
  withDb((db) => {
    const { add, one, food, fun, checking, pay } = small(db);
    for (const [category, cents] of [
      [food, 1000],
      [fun, 100_000],
    ] as const)
      db.prepare(
        "INSERT INTO budget_baselines(category_id,from_month,amount_cents) VALUES(?,?,?)",
      ).run(category, "2026-01", cents);
    add("2026-03-02", -900, "Market");
    add("2026-03-04", -300, "Arcade", fun);
    add("2026-03-05", 5000, "Job", pay, checking, "INCOME");
    add("2026-03-06", 100, "Unknown", fun);
    const bill = one(
      "INSERT INTO recurrings(name,decision) VALUES('Gym','confirmed')",
    );
    one(
      "INSERT INTO recurring_occurrences(recurring_id,due_date,amount_cents) VALUES(?,'2026-03-20',-4000)",
      bill,
    );
    retype(db);
    const view = analyze(db, { kind: "overview" }, TODAY) as Overview;
    expect(view.summary).toEqual(summarizeMonth(db, { asOf: TODAY }));
    expect(view.pace).toHaveLength(31);
    expect(view.pace[0]!.spentCents).toBe(0);
    expect(view.pace[9]).toEqual({
      day: 10,
      spentCents: view.summary.spentToDateCents,
      ceilingCents: view.summary.paceCeilingCents,
    });
    expect(view.pace[10]!.spentCents).toBeNull();
    expect(view.reviewCount).toBe(listReview(db, { limit: 50 }).items.length);
    expect(view.reviewCount).toBeGreaterThan(0);
    expect(view.budgets).toEqual([
      {
        categoryId: food,
        name: "Food",
        effectiveCents: 1000,
        netSpendCents: 900,
        expectedCents: 0,
        remainingCents: 100,
      },
    ]);
    expect(view.bills).toMatchObject([
      { name: "Gym", dueDate: "2026-03-20", amountCents: -4000 },
    ]);
    expect(view.net).toEqual({
      incomeCents: 5000,
      spendingCents: 1100,
      netCents: 3900,
    });
  });
});

test("Overview: a payback on its way, and a bill still to come, count in their budgets", () => {
  withDb((db) => {
    const { add, one, food, fun } = small(db);
    const budget = db.prepare(
      "INSERT INTO budget_baselines(category_id,from_month,amount_cents) VALUES(?,'2026-01',?)",
    );
    budget.run(food, 2500);
    budget.run(fun, 1000);
    const bill = one(
      "INSERT INTO recurrings(name,decision) VALUES('Rent','confirmed')",
    );
    one(
      `INSERT INTO recurring_occurrences(recurring_id,due_date,amount_cents,status,matched_transaction_id)
       VALUES(?,'2026-03-01',-4500,'matched',?)`,
      bill,
      add("2026-03-01", -4500, "Rent"),
    );
    const credit = one(
      "INSERT INTO recurring_occurrences(recurring_id,due_date,amount_cents) VALUES(?,'2026-03-20',2000)",
      bill,
    );
    retype(db);
    const read = () => analyze(db, { kind: "overview" }, TODAY) as Overview;
    const line = (id: string, month = "2026-03", today = TODAY) =>
      readBudgets(db, month, today).items.find((i) => i.categoryId === id)!;

    // The payback goes where the bill's own charge went.
    expect(line(food)).toMatchObject({
      netSpendCents: 4500,
      recurringSpentCents: 4500,
      expectedCents: -2000,
      leftCents: 0,
    });
    expect(read().budgets).toEqual([]);
    // Over the month's end it is only what was spent.
    expect(line(food, "2026-03", "2026-04-02")).toMatchObject({
      expectedCents: 0,
      leftCents: -2000,
    });

    // Anything more than the bill is pressure again.
    add("2026-03-05", -100, "Market");
    retype(db);
    expect(line(food)).toMatchObject({
      netSpendCents: 4600,
      recurringSpentCents: 4500,
    });
    expect(read().budgets).toMatchObject([
      { categoryId: food, expectedCents: -2000, remainingCents: -100 },
    ]);
    // Without the payback it is over by all of it.
    db.prepare(
      "UPDATE recurring_occurrences SET status='skipped' WHERE id=?",
    ).run(credit);
    expect(line(food).leftCents).toBe(-2100);

    const gym = one(
      "INSERT INTO recurrings(name,decision) VALUES('Gym','confirmed')",
    );
    one(
      "INSERT INTO recurring_occurrences(recurring_id,due_date,amount_cents,category_id) VALUES(?,'2026-03-25',-1200,?)",
      gym,
      fun,
    );
    expect(line(fun)).toMatchObject({ expectedCents: 1200, leftCents: -200 });
    expect(read().budgets.map((b) => b.categoryId)).toEqual([food, fun]);
  });
});

test("unusual spending: each rule says why, and ordinary spending is quiet", () => {
  withDb((db) => {
    const { add, one, fun } = small(db);
    const bill = (name: string, charges: [string, number][], flag = 0) => {
      const id = one(
        `INSERT INTO recurrings(name,merchant,interval,amount_cents,decision,price_changed)
 VALUES(?,?,'monthly',?,'confirmed',?)`,
        name,
        name,
        charges.at(-1)![1],
        flag,
      );
      for (const [day, cents] of charges)
        one(
          `INSERT INTO recurring_occurrences(recurring_id,due_date,amount_cents,status,matched_transaction_id)
 VALUES(?,?,?,'matched',?)`,
          id,
          day,
          cents,
          add(day, cents, name, null),
        );
    };
    for (const day of ["2025-12-01", "2026-01-01", "2026-02-01"])
      add(day, -2000, "Market");
    add("2026-03-01", -12000, "Market");
    add("2026-03-02", -2500, "Market");
    bill(
      "Stream",
      [
        ["2025-10-05", -1000],
        ["2025-11-05", -1000],
        ["2025-12-05", -1000],
        ["2026-01-05", -1000],
        ["2026-02-05", -1000],
        ["2026-03-05", -1500],
      ],
      1,
    );
    bill("Box", [
      ["2026-02-08", -700],
      ["2026-03-08", -700],
    ]);
    add("2025-12-15", -1000, "Arcade", fun);
    add("2026-03-03", -9000, "Cinema", fun);
    retype(db);
    const { items } = analyze(db, { kind: "unusual" }, TODAY) as Unusual;
    expect(items.map((i) => [i.rule, i.why])).toEqual([
      [
        "category-high",
        "Food is at $145.00 this month, against $20.00 in an average month.",
      ],
      [
        "category-high",
        "Fun is at $90.00 this month, against $3.33 in an average month.",
      ],
      ["price-rise", "Stream went up from $10.00 to $15.00."],
      [
        "large-charge",
        "$120.00 at Market, where a charge is usually about $20.00.",
      ],
      [
        "new-recurring",
        "Box is a new recurring charge, first seen on February 8 at $7.00.",
      ],
    ]);
  });
});

test("comparisons handle leap days, month lengths, week starts and partial-month averages", () => {
  withDb((db) => {
    const { add } = small(db);
    add("2015-02-28", -1500, "LeapMon");
    add("2016-02-29", -2000, "LeapMon");
    add("2023-02-28", -1100, "LeapPrev");
    add("2024-02-29", -2200, "LeapNow");
    add("2026-01-31", -3000, "EndJan");
    add("2026-02-28", -4000, "EndFeb");
    add("2026-02-20", -6000, "PartialPrev");
    add("2026-03-10", -5000, "PartialNow");
    retype(db);

    const leapDay = analyze(
      db,
      {
        kind: "query",
        measure: "spending",
        range: { from: "2024-02-29", to: "2024-02-29" },
        compare: "last-year",
        groupBy: ["day"],
      },
      "2024-03-01",
    ) as QueryResult;
    expect(leapDay.previousTotal).toBe(1100);
    expect(leapDay.groups).toEqual([
      { key: "2024-02-29", label: "2024-02-29", value: 2200, previous: 1100 },
    ]);

    // 2016-02-29 is a Monday; shifting 2015-02-28 forward must not drop into 2016-02-22.
    const leapWeek = analyze(
      db,
      {
        kind: "query",
        measure: "spending",
        range: { from: "2016-02-29", to: "2016-03-06" },
        compare: "last-year",
        groupBy: ["week"],
      },
      "2016-03-10",
    ) as QueryResult;
    expect(leapWeek.previousTotal).toBe(1500);
    expect(leapWeek.groups).toEqual([
      { key: "2016-02-29", label: "2016-02-29", value: 2000, previous: 1500 },
    ]);

    // Jan 31 folds into Feb 28 when comparing Feb with the previous month.
    const febVsJan = analyze(
      db,
      {
        kind: "query",
        measure: "spending",
        range: { from: "2026-02-01", to: "2026-02-28" },
        compare: "previous-period",
        groupBy: ["day"],
      },
      TODAY,
    ) as QueryResult;
    expect(febVsJan.previousTotal).toBe(3000);
    expect(febVsJan.groups.reduce((n, g) => n + g.previous!, 0)).toBe(3000);

    // Partial-month range (1 month) compared with a previous period spanning 2 months.
    const partial = analyze(
      db,
      {
        kind: "query",
        measure: "average",
        range: { from: "2026-03-05", to: "2026-03-20" },
        compare: "previous-period",
        groupBy: ["category"],
      },
      "2026-03-20",
    ) as QueryResult;
    const earlier = analyze(
      db,
      {
        kind: "query",
        measure: "average",
        range: partial.previousRange!,
        groupBy: ["category"],
      },
      "2026-03-20",
    ) as QueryResult;
    expect(partial.previousTotal).toBe(earlier.total);
    expect(partial.groups[0]!.previous).toBe(earlier.groups[0]!.value);
  });
});

test("cash flow omits orphan total on a net-zero group and balances negative income", () => {
  withDb((db) => {
    const { add, fun, pay, checking } = small(db);
    add("2026-02-03", -5000, "Market");
    add("2026-02-04", 5000, "Arcade", fun);
    retype(db);
    const zero = flow(db);
    expect(zero.incomeCents).toBe(0);
    expect(zero.spendingCents).toBe(0);
    expect(zero.nodes.some((n) => n.kind === "total")).toBe(false);
    balanced(zero);

    // Negative income plus net refund still balances with a shortfall.
    add("2026-02-05", -9000, "Clawback", pay, checking, "INCOME");
    add("2026-02-06", 2000, "Arcade", fun);
    retype(db);
    const loss = flow(db);
    expect(loss.incomeCents).toBe(-9000);
    expect(loss.spendingCents).toBe(-2000);
    expect(loss.leftCents).toBe(-7000);
    balanced(loss);
  });
});

test("unusual spending avoids false alerts on short history, blank merchants and bimodal medians", () => {
  withDb((db) => {
    const { add, one } = small(db);
    // History only starts in Jan 2026; a monthly bill from Jan is not provably new.
    const id = one(
      "INSERT INTO recurrings(name,merchant,interval,amount_cents,decision) VALUES('Rent','Landlord','monthly',-150000,'confirmed')",
    );
    for (const day of ["2026-01-05", "2026-02-05", "2026-03-05"])
      one(
        "INSERT INTO recurring_occurrences(recurring_id,due_date,amount_cents,status,matched_transaction_id) VALUES(?,?,?,'matched',?)",
        id,
        day,
        -150000,
        add(day, -150000, "Landlord"),
      );
    // Blank merchants should never be pooled together.
    for (const day of ["2026-01-10", "2026-01-11", "2026-01-12"])
      add(day, -500, "   ");
    add("2026-03-01", -12000, "   ");
    // Bimodal even-length history ($10, $10, $100, $100 -> median $55): $100 is not 3x usual.
    add("2026-01-02", -1000, "Store");
    add("2026-01-08", -1000, "Store");
    add("2026-01-15", -10000, "Store");
    add("2026-01-22", -10000, "Store");
    add("2026-03-02", -10000, "Store");
    retype(db);

    const { items } = analyze(db, { kind: "unusual" }, TODAY) as Unusual;
    expect(items.filter((i) => i.rule === "new-recurring")).toEqual([]);
    expect(items.filter((i) => i.rule === "large-charge")).toEqual([]);
  });
});

test("explicit includeExcluded: false overrides an excluded filter", () => {
  withDb((db) => {
    const { add } = small(db);
    const id = add("2026-02-10", -4000, "Market");
    db.prepare("UPDATE transactions SET excluded=1 WHERE id=?").run(id);
    retype(db);
    expect(
      query(db, { filters: { excluded: true }, includeExcluded: false }).total,
    ).toBe(0);
    expect(query(db, { filters: { excluded: true } }).total).toBe(4000);
  });
});

test("a range in weeks is compared with the same days of the weeks before", () => {
  withDb((db) => {
    // Tuesday: this week so far is two days.
    const asked = (range: Ask) =>
      query(db, { range, compare: "previous-period" });
    expect(asked({ last: 1, unit: "week", until: "today" })).toMatchObject({
      range: { from: "2026-03-09", to: "2026-03-10" },
      previousRange: { from: "2026-03-02", to: "2026-03-03" },
    });
    expect(asked({ last: 2, unit: "week", until: "last" })).toMatchObject({
      range: { from: "2026-02-23", to: "2026-03-08" },
      previousRange: { from: "2026-02-09", to: "2026-02-22" },
    });
    expect(asked({ last: 1, unit: "month", until: "last" })).toMatchObject({
      range: { from: "2026-02-01", to: "2026-02-28" },
      previousRange: { from: "2026-01-01", to: "2026-01-31" },
    });
  });
});

test("the no-budget projection uses all spending on the usual days", () => {
  withDb((db) => {
    const { add, one, fun } = small(db);
    const projected = (today: string) =>
      (analyze(db, { kind: "overview" }, today) as Overview).projection;
    // Too little to go by, then this month's own days.
    add("2026-01-01", -3000, "Market");
    retype(db);
    expect(projected("2026-01-06")).toBeNull();
    expect(projected("2026-01-10")).toEqual({
      totalCents: 3000 + 6300,
      months: [],
    });
    expect(projected("2026-01-31")).toBeNull();

    // January and February: 3000 + 2900 over 59 days, so 100 a day.
    add("2026-02-10", -2900, "Market");
    add("2026-03-02", -900, "Market");
    retype(db);
    expect(projected("2026-03-10")).toEqual({
      totalCents: 900 + 2100,
      months: ["2026-01", "2026-02"],
    });

    // Paid bills count in the average, and refunds don't make spending shrink.
    const bill = one(
      "INSERT INTO recurrings(name,decision) VALUES('Gym','confirmed')",
    );
    one(
      "INSERT INTO recurring_occurrences(recurring_id,due_date,amount_cents,matched_transaction_id) VALUES(?,'2026-02-20',-4000,?)",
      bill,
      add("2026-02-20", -4000, "Gym", fun),
    );
    retype(db);
    expect(projected("2026-03-10")!.totalCents).toBe(
      900 + Math.floor((9900 * 21) / 59),
    );
    const feb = analyze(db, { kind: "overview" }, "2026-02-28") as Overview;
    expect(feb.summary.spentToDateCents).toBe(6900);
    expect(feb.pace.at(-1)?.spentCents).toBe(6900);
    expect(
      summarizeMonth(db, { asOf: "2026-12-01", month: "2026-03" }).averageCents,
    ).toBe(4950);
    add("2026-02-21", 50_000, "Market");
    retype(db);
    expect(projected("2026-03-10")!.totalCents).toBe(900);
  });
});

test("Settings controls the actual months used for historical comparisons", () => {
  withDb((db) => {
    const { add } = small(db);
    add("2025-01-01", -12000, "Market");
    add("2025-07-02", -6000, "Market");
    add("2025-12-31", -3000, "Market");
    add("2026-01-01", -99999, "Market");
    retype(db);
    const average = () =>
      summarizeMonth(db, { asOf: "2026-03-10", month: "2026-01" }).averageCents;
    expect(average()).toBe(1500);
    setAverage(db, 12);
    expect(average()).toBe(1750);
    setAverage(db, 3);
    expect(average()).toBe(1000);
  });
});

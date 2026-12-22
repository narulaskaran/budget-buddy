// Budgets, rollover, the month summary and copy-forward suggestions.
// Arithmetic lives in the domain; this file loads facts and writes amounts.
import { randomUUIDv7 } from "node:crypto";
import { addMonths, monthOf, type MonthSummary } from "@budget-buddy/domain";
import { edit, type Actor } from "./audit.ts";
import { CatalogError } from "./catalog.ts";
import { getCategory } from "./categories.ts";
import type { Db } from "./database.ts";
import { loadBudgetFacts } from "./facts.ts";
import { summarizeMonth } from "./summary.ts";

const USER: Actor = { actor: "user" };
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const CENTS_LIMIT = 1_000_000_000_000;

type Change = {
  entity: string;
  rowId: string;
  field: string;
  value: string | number | null;
};
type Creation = {
  entity: string;
  rowId: string;
  create: Record<string, string | number | null>;
};

function monthOrThrow(month: string, field = "month") {
  if (!MONTH.test(month) || month < "0001-01")
    throw new CatalogError(400, "Check the highlighted fields.", {
      [field]: "Enter a month as YYYY-MM.",
    });
  return month;
}

function centsOrThrow(amount: number) {
  if (!Number.isInteger(amount) || amount < 0 || amount > CENTS_LIMIT)
    throw new CatalogError(400, "Check the highlighted fields.", {
      amountCents: "Enter a whole number of cents.",
    });
  return amount;
}

function liveCategory(db: Db, id: string) {
  const category = getCategory(db, id);
  if (!category)
    throw new CatalogError(404, "That category does not exist.", {
      id: "Choose a category that exists.",
    });
  return category;
}

function settingsId(db: Db) {
  const id = db
    .prepare("SELECT id FROM settings WHERE deleted_at IS NULL")
    .pluck()
    .get() as string | undefined;
  if (!id) throw new CatalogError(500, "Settings are missing.");
  return id;
}

export function readBudgeting(db: Db) {
  const row = db
    .prepare(
      "SELECT budgeting_off AS budgetingOff FROM settings WHERE deleted_at IS NULL",
    )
    .get() as { budgetingOff: number } | undefined;
  return { off: Boolean(row?.budgetingOff) };
}

export function setBudgeting(db: Db, off: boolean, who: Actor = USER) {
  edit(db, who, [
    {
      entity: "settings",
      rowId: settingsId(db),
      field: "budgeting_off",
      value: Number(off),
    },
  ]);
  return readBudgeting(db);
}

export function setRollover(
  db: Db,
  categoryId: string,
  input: { mode: "on" | "off" | "reset"; month?: string },
  today: string,
  who: Actor = USER,
) {
  liveCategory(db, categoryId);
  const current = monthOf(today);
  let value: string | null;
  if (input.mode === "off") value = null;
  else if (input.mode === "reset")
    value = monthOrThrow(input.month ?? current, "month");
  else value = monthOrThrow(input.month ?? current, "month");
  edit(db, who, [
    {
      entity: "categories",
      rowId: categoryId,
      field: "rollover_start_month",
      value,
    },
  ]);
  return getCategory(db, categoryId)!;
}

function liveBaseline(db: Db, categoryId: string, fromMonth: string) {
  return db
    .prepare(
      `SELECT id, amount_cents FROM budget_baselines
       WHERE category_id=? AND from_month=? AND deleted_at IS NULL`,
    )
    .get(categoryId, fromMonth) as
    { id: string; amount_cents: number } | undefined;
}

function liveOverride(db: Db, categoryId: string, month: string) {
  return db
    .prepare(
      `SELECT id, amount_cents FROM budget_overrides
       WHERE category_id=? AND month=? AND deleted_at IS NULL`,
    )
    .get(categoryId, month) as { id: string; amount_cents: number } | undefined;
}

export function setBudget(
  db: Db,
  categoryId: string,
  input: {
    month: string;
    amountCents: number;
    scope: "this-month" | "from-now-on";
  },
  who: Actor = USER,
) {
  liveCategory(db, categoryId);
  const month = monthOrThrow(input.month);
  const amount = centsOrThrow(input.amountCents);
  const changes: (Change | Creation)[] = [];
  if (input.scope === "this-month") {
    const existing = liveOverride(db, categoryId, month);
    if (existing)
      changes.push({
        entity: "budget_overrides",
        rowId: existing.id,
        field: "amount_cents",
        value: amount,
      });
    else
      changes.push({
        entity: "budget_overrides",
        rowId: randomUUIDv7(),
        create: { category_id: categoryId, month, amount_cents: amount },
      });
  } else if (input.scope === "from-now-on") {
    const existing = liveBaseline(db, categoryId, month);
    if (existing)
      changes.push({
        entity: "budget_baselines",
        rowId: existing.id,
        field: "amount_cents",
        value: amount,
      });
    else
      changes.push({
        entity: "budget_baselines",
        rowId: randomUUIDv7(),
        create: {
          category_id: categoryId,
          from_month: month,
          amount_cents: amount,
        },
      });
  } else
    throw new CatalogError(400, "Check the highlighted fields.", {
      scope: "Choose this month only or from now on.",
    });
  edit(db, who, changes);
  return readBudgets(db, month);
}

export function clearBudget(
  db: Db,
  categoryId: string,
  input: { month: string; scope: "this-month" | "from-now-on" },
  who: Actor = USER,
) {
  liveCategory(db, categoryId);
  const month = monthOrThrow(input.month);
  const existing =
    input.scope === "this-month"
      ? liveOverride(db, categoryId, month)
      : input.scope === "from-now-on"
        ? liveBaseline(db, categoryId, month)
        : undefined;
  if (input.scope !== "this-month" && input.scope !== "from-now-on")
    throw new CatalogError(400, "Check the highlighted fields.", {
      scope: "Choose this month only or from now on.",
    });
  if (existing)
    edit(db, who, [
      {
        entity:
          input.scope === "this-month"
            ? "budget_overrides"
            : "budget_baselines",
        rowId: existing.id,
        field: "deleted_at",
        value: new Date().toISOString(),
      },
    ]);
  return readBudgets(db, month);
}

export function readBudgets(db: Db, month: string) {
  monthOrThrow(month);
  const facts = loadBudgetFacts(db);
  const summary = summarizeMonth(db, { asOf: `${month}-01`, month });
  const baselines = db
    .prepare(
      `SELECT category_id AS categoryId, from_month AS fromMonth, amount_cents AS amountCents
       FROM budget_baselines WHERE deleted_at IS NULL ORDER BY from_month, id`,
    )
    .all() as { categoryId: string; fromMonth: string; amountCents: number }[];
  const overrides = db
    .prepare(
      `SELECT category_id AS categoryId, month, amount_cents AS amountCents
       FROM budget_overrides WHERE deleted_at IS NULL AND month=?`,
    )
    .all(month) as { categoryId: string; month: string; amountCents: number }[];
  const overrideOf = new Map(
    overrides.map((o) => [o.categoryId, o.amountCents]),
  );
  return {
    month,
    budgetingOff: Boolean(facts.budgetingOff),
    items: summary.categories.map((c) => {
      const past = baselines.filter(
        (b) => b.categoryId === c.categoryId && b.fromMonth <= month,
      );
      const baseline = past.at(-1) ?? null;
      const override = overrideOf.get(c.categoryId);
      return {
        ...c,
        source:
          override !== undefined
            ? ("this-month" as const)
            : baseline
              ? ("from-now-on" as const)
              : null,
        baselineCents: baseline?.amountCents ?? null,
        overrideCents: override ?? null,
        rolloverStartMonth:
          facts.rollovers.find((r) => r.categoryId === c.categoryId)
            ?.startMonth ?? null,
      };
    }),
  };
}

export function readMonthSummary(
  db: Db,
  month: string,
  asOf: string,
): MonthSummary {
  monthOrThrow(month);
  return summarizeMonth(db, { asOf, month });
}

function historyStart(db: Db, facts: ReturnType<typeof loadBudgetFacts>) {
  if (facts.historyStartDate) return facts.historyStartDate;
  return (
    (db
      .prepare(
        "SELECT min(cash_date) FROM v_ledger_lines WHERE cash_date IS NOT NULL",
      )
      .pluck()
      .get() as string | null) ?? undefined
  );
}

/** Last three complete months, same completeness rule as the domain. */
export function completeMonths(db: Db, month: string, asOf: string): string[] {
  const current = monthOf(asOf);
  const start = historyStart(db, loadBudgetFacts(db));
  if (!start) return [];
  const months: string[] = [];
  const anchor = month < current ? month : current;
  for (let back = 1; back <= 3; back += 1) {
    const m = addMonths(anchor, -back);
    if (`${m}-01` >= start) months.unshift(m);
  }
  return months;
}

export function budgetSuggestions(db: Db, month: string, asOf: string) {
  monthOrThrow(month);
  const months = completeMonths(db, month, asOf);
  const facts = loadBudgetFacts(db);
  const summaries = months.map((m) => summarizeMonth(db, { asOf, month: m }));
  const items = facts.categories.map((c) => {
    if (!months.length)
      return { categoryId: c.id, amountCents: null as number | null };
    const sum = summaries.reduce((n, summary) => {
      const row = summary.categories.find((x) => x.categoryId === c.id);
      return n + (row?.netSpendCents ?? 0);
    }, 0);
    return {
      categoryId: c.id,
      amountCents: Math.max(0, Math.floor(sum / months.length)),
    };
  });
  return { month, months, items, applied: false };
}

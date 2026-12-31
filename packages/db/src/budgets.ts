// Budgets, rollover, the month summary and copy-forward suggestions.
// Arithmetic lives in the domain; this file loads facts and writes amounts.
import { randomUUIDv7 } from "node:crypto";
import {
  addMonths,
  dayOfMonth,
  monthOf,
  type MonthSummary,
} from "@budget-buddy/domain";
import { payoffMonths } from "../../domain/src/budget.ts";
import { total } from "../../domain/src/money.ts";
import { edit, type Actor } from "./audit.ts";
import { CatalogError } from "./catalog.ts";
import { getCategory } from "./categories.ts";
import type { Db } from "./database.ts";
import { loadBudgetFacts } from "./facts.ts";
import { STARTED, VISIBLE } from "./filters.ts";
import { categoryTotals, monthlyCategoryTotals } from "./ledger.ts";
import { summarizeMonth, wholeFrom } from "./summary.ts";

const USER: Actor = { actor: "user" };
const MONTH = /^(19|20)\d{2}-(0[1-9]|1[0-2])$/;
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

function isDate(date: string) {
  try {
    return dayOfMonth(date) > 0;
  } catch {
    return false;
  }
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

export function readAverage(db: Db) {
  return db
    .prepare(
      "SELECT average_months AS months FROM settings WHERE deleted_at IS NULL",
    )
    .get() as { months: number };
}
export function setAverage(db: Db, months: number) {
  if (![3, 6, 12].includes(months))
    throw new CatalogError(400, "Choose 3, 6 or 12 months.");
  const batch = edit(db, USER, [
    {
      entity: "settings",
      rowId: settingsId(db),
      field: "average_months",
      value: months,
    },
  ]);
  return { ...readAverage(db), batch };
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
  const batch = edit(db, who, [
    {
      entity: "settings",
      rowId: settingsId(db),
      field: "budgeting_off",
      value: Number(off),
    },
  ]);
  return { ...readBudgeting(db), batch };
}

export type StartDate = {
  /** Null shows everything the banks have sent. */
  date: string | null;
  /** The first transaction there is, hidden or not. */
  firstDate: string | null;
  /** How many the date hides. */
  hidden: number;
};

export function readStartDate(db: Db): StartDate {
  const date = db
    .prepare("SELECT start_date FROM settings WHERE deleted_at IS NULL")
    .pluck()
    .get() as string | null | undefined;
  const all = db
    .prepare(
      `SELECT min(t.date) firstDate, count(*) FILTER (WHERE NOT ${STARTED}) hidden
 FROM transactions t WHERE ${VISIBLE}`,
    )
    .get() as Omit<StartDate, "date">;
  return { date: date ?? null, ...all };
}

/** Hides what is dated before `date`. Nothing is deleted: null shows it again. */
export function setStartDate(
  db: Db,
  date: string | null,
  today: string,
  who: Actor = USER,
) {
  if (date !== null) {
    if (!isDate(date))
      throw new CatalogError(400, "Enter a real date.", {
        date: "Enter a real date.",
      });
    if (date > today)
      throw new CatalogError(400, "Choose today or earlier.", {
        date: "Choose today or earlier.",
      });
  }
  const batch = edit(db, who, [
    {
      entity: "settings",
      rowId: settingsId(db),
      field: "start_date",
      value: date,
    },
  ]);
  return { ...readStartDate(db), batch };
}

type RolloverMode = "on" | "off" | "reset";

/** On and reset start at `month`; off forgets the start. */
function rolloverChange(
  categoryId: string,
  mode: RolloverMode,
  month: string,
): Change {
  return {
    entity: "categories",
    rowId: categoryId,
    field: "rollover_start_month",
    value: mode === "off" ? null : monthOrThrow(month),
  };
}

export function setRollover(
  db: Db,
  categoryId: string,
  input: { mode: RolloverMode; month?: string },
  today: string,
  who: Actor = USER,
) {
  liveCategory(db, categoryId);
  const batch = edit(db, who, [
    rolloverChange(categoryId, input.mode, input.month ?? monthOf(today)),
  ]);
  return { ...getCategory(db, categoryId)!, batch };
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

function baselineChange(
  db: Db,
  categoryId: string,
  fromMonth: string,
  amount: number,
): Change | Creation {
  const existing = liveBaseline(db, categoryId, fromMonth);
  return existing
    ? {
        entity: "budget_baselines",
        rowId: existing.id,
        field: "amount_cents",
        value: amount,
      }
    : {
        entity: "budget_baselines",
        rowId: randomUUIDv7(),
        create: {
          category_id: categoryId,
          from_month: fromMonth,
          amount_cents: amount,
        },
      };
}

function overrideChange(
  db: Db,
  categoryId: string,
  month: string,
  amount: number,
): Change | Creation {
  const existing = liveOverride(db, categoryId, month);
  return existing
    ? {
        entity: "budget_overrides",
        rowId: existing.id,
        field: "amount_cents",
        value: amount,
      }
    : {
        entity: "budget_overrides",
        rowId: randomUUIDv7(),
        create: { category_id: categoryId, month, amount_cents: amount },
      };
}

/**
 * The amount, the rollover switch, or both, as one batch so one Undo takes
 * back the whole save.
 */
export function setBudget(
  db: Db,
  categoryId: string,
  input: {
    month: string;
    amountCents?: number;
    scope?: "this-month" | "from-now-on";
    rollover?: { mode: RolloverMode; month: string };
  },
  who: Actor = USER,
  today?: string,
) {
  liveCategory(db, categoryId);
  const month = monthOrThrow(input.month);
  const changes: (Change | Creation)[] = [];
  if (input.amountCents !== undefined) {
    const amount = centsOrThrow(input.amountCents);
    if (input.scope === "this-month")
      changes.push(overrideChange(db, categoryId, month, amount));
    else if (input.scope === "from-now-on")
      changes.push(baselineChange(db, categoryId, month, amount));
    else
      throw new CatalogError(400, "Check the highlighted fields.", {
        scope: "Choose this month only or from now on.",
      });
  }
  if (input.rollover)
    changes.push(
      rolloverChange(categoryId, input.rollover.mode, input.rollover.month),
    );
  if (!changes.length)
    throw new CatalogError(400, "Check the highlighted fields.", {
      amountCents: "Enter an amount or change the rollover.",
    });
  const batch = edit(db, who, changes);
  return { ...readBudgets(db, month, today), batch };
}

/** Several "from now on" amounts at once: the suggested budgets, on request. */
export function applyBudgets(
  db: Db,
  input: {
    month: string;
    items: { categoryId: string; amountCents: number }[];
  },
  who: Actor = USER,
  today?: string,
) {
  const month = monthOrThrow(input.month);
  const seen = new Set<string>();
  const changes = input.items.map(({ categoryId, amountCents }) => {
    if (seen.has(categoryId))
      throw new CatalogError(400, "Check the highlighted fields.", {
        items: "Each category can appear once.",
      });
    seen.add(categoryId);
    liveCategory(db, categoryId);
    return baselineChange(db, categoryId, month, centsOrThrow(amountCents));
  });
  if (!changes.length)
    throw new CatalogError(400, "Check the highlighted fields.", {
      items: "Choose at least one category.",
    });
  const batch = edit(db, who, changes);
  return { ...readBudgets(db, month, today), batch };
}

export function clearBudget(
  db: Db,
  categoryId: string,
  input: { month: string; scope: "this-month" | "from-now-on" },
  who: Actor = USER,
  today?: string,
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
  const batch = existing
    ? edit(db, who, [
        {
          entity:
            input.scope === "this-month"
              ? "budget_overrides"
              : "budget_baselines",
          rowId: existing.id,
          field: "deleted_at",
          value: new Date().toISOString(),
        },
      ])
    : null;
  return { ...readBudgets(db, month, today), batch };
}

/** `today` decides what is still expected; without it, the month's 1st. */
export function readBudgets(db: Db, month: string, today = `${month}-01`) {
  monthOrThrow(month);
  const facts = loadBudgetFacts(db);
  const summary = summarizeMonth(db, { asOf: today, month });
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
  const next = addMonths(month, 1);
  const allOverrides = db
    .prepare(
      `SELECT category_id AS categoryId, amount_cents AS amountCents
       FROM budget_overrides WHERE deleted_at IS NULL AND month=?`,
    )
    .all(next) as { categoryId: string; amountCents: number }[];
  const nextOverrideOf = new Map(
    allOverrides.map((o) => [o.categoryId, o.amountCents]),
  );
  const planned = Boolean(
    db
      .prepare(
        `SELECT 1 FROM budget_baselines WHERE deleted_at IS NULL
         UNION ALL SELECT 1 FROM budget_overrides WHERE deleted_at IS NULL LIMIT 1`,
      )
      .get(),
  );
  const groupOf = new Map(
    (
      db
        .prepare(
          "SELECT id, group_id AS groupId FROM categories WHERE deleted_at IS NULL",
        )
        .all() as { id: string; groupId: string }[]
    ).map((row) => [row.id, row.groupId]),
  );
  const groups = new Map<
    string,
    { spent: number[]; budgeted: number[]; limit: number[] }
  >();
  for (const c of summary.categories) {
    const groupId = groupOf.get(c.categoryId)!;
    const group = groups.get(groupId) ?? {
      spent: [],
      budgeted: [],
      limit: [],
    };
    group.spent.push(c.netSpendCents);
    // A carried amount is part of the budget with or without one of its own.
    if (c.budgeted || c.rolloverInCents !== 0) {
      group.budgeted.push(c.netSpendCents);
      group.limit.push(c.effectiveCents);
    }
    groups.set(groupId, group);
  }
  return {
    month,
    budgetingOff: Boolean(facts.budgetingOff),
    /** Whether any budget was ever set, in any month. */
    planned,
    uncategorizedSpendCents: categoryTotals(db, month).get(null) ?? 0,
    groups: [...groups].map(([groupId, g]) => ({
      groupId,
      spentCents: total(g.spent),
      /** In the budgeted categories only, to set against the limit. */
      budgetedSpentCents: total(g.budgeted),
      limitCents: total(g.limit),
    })),
    items: summary.categories.map((c) => {
      const past = baselines.filter(
        (b) => b.categoryId === c.categoryId && b.fromMonth <= month,
      );
      const baseline = past.at(-1) ?? null;
      const override = overrideOf.get(c.categoryId);
      const nextAmount =
        nextOverrideOf.get(c.categoryId) ??
        baselines
          .filter((b) => b.categoryId === c.categoryId && b.fromMonth <= next)
          .at(-1)?.amountCents;
      const leftCents = total([
        c.effectiveCents,
        -c.netSpendCents,
        -c.expectedCents,
      ]);
      return {
        ...c,
        /** After what is still expected, like Free to Spend. */
        leftCents,
        /** A month that is over has already passed its overspending on. */
        payoffMonths:
          month < monthOf(today)
            ? null
            : payoffMonths(facts, c.categoryId, month, leftCents),
        nextMonthCents: nextAmount ?? null,
        /** When a later "from now on" amount takes over, if one does. */
        nextChangeMonth:
          baselines.find(
            (b) => b.categoryId === c.categoryId && b.fromMonth > month,
          )?.fromMonth ?? null,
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

/** Last three complete months, same completeness rule as the domain. */
export function completeMonths(db: Db, month: string, asOf: string): string[] {
  const current = monthOf(asOf);
  const start = wholeFrom(db, loadBudgetFacts(db));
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
  const spent = months.length
    ? monthlyCategoryTotals(db, months[0]!, months.at(-1)!)
    : new Map<string, Map<string | null, number>>();
  const items = facts.categories.map((c) => {
    if (!months.length)
      return { categoryId: c.id, amountCents: null as number | null };
    const sum = total(months.map((m) => spent.get(m)?.get(c.id) ?? 0));
    return {
      categoryId: c.id,
      amountCents: Math.max(0, Math.floor(sum / months.length)),
    };
  });
  return { month, months, items, applied: false };
}

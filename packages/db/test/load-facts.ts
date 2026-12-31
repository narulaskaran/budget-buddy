// Loads domain facts, including budgets, into a database that already has the
// starter categories. Returns alias to id.
import type { Facts } from "@budget-buddy/domain";
import type { Db } from "../src/database.ts";
import { insert, load } from "./ledger-helpers.ts";

export function loadFull(db: Db, facts: Facts) {
  const id = load(db, facts);
  for (const b of facts.baselines)
    insert(db, "budget_baselines", {
      category_id: id(b.categoryId),
      from_month: b.fromMonth,
      amount_cents: b.amountCents,
    });
  for (const o of facts.overrides)
    insert(db, "budget_overrides", {
      category_id: id(o.categoryId),
      month: o.month,
      amount_cents: o.amountCents,
    });
  for (const r of facts.rollovers)
    db.prepare("UPDATE categories SET rollover_start_month=? WHERE id=?").run(
      r.startMonth,
      id(r.categoryId),
    );
  if (facts.averageWindow)
    db.prepare("UPDATE settings SET average_months=?").run(facts.averageWindow);
  if (facts.budgetingOff)
    db.prepare("UPDATE settings SET budgeting_off=1").run();
  if (facts.historyStartDate)
    db.prepare("UPDATE settings SET history_start_date=?").run(
      facts.historyStartDate,
    );
  return id;
}

export function mapSummary<T extends { categories: { categoryId: string }[] }>(
  summary: T,
  id: (alias: string) => string,
  aliases: string[],
): T {
  const toAlias = new Map(aliases.map((alias) => [id(alias), alias]));
  return {
    ...summary,
    categories: summary.categories
      .filter((c) => toAlias.has(c.categoryId))
      .map((c) => ({ ...c, categoryId: toAlias.get(c.categoryId)! })),
  };
}

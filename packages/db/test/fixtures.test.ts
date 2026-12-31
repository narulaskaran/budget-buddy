import { reconcileSplits } from "@budget-buddy/domain";
import { test, expect } from "vitest";
import { randomUUIDv7 } from "node:crypto";
import { drizzle } from "drizzle-orm/better-sqlite3";
import {
  specScenarios,
  typeScenarios,
  ruleScenarios,
} from "@budget-buddy/domain/fixtures";
import { setup } from "./helpers.ts";
import * as s from "../src/schema.ts";
import { replaceSplits } from "../src/splits.ts";
test("every domain step loads with real keys and foreign keys enabled", () => {
  const { db } = setup(),
    orm = drizzle(db);
  for (const scenario of [...specScenarios, ...ruleScenarios, ...typeScenarios])
    for (const step of scenario.steps) {
      const keys = new Map<string, string>();
      function id(alias: string) {
        if (!keys.has(alias)) keys.set(alias, randomUUIDv7());
        return keys.get(alias)!;
      }
      const f = step.facts;
      orm
        .update(s.settings)
        .set({
          averageMonths: f.averageWindow ?? 6,
          budgetingOff: f.budgetingOff ?? false,
          historyStartDate: f.historyStartDate ?? null,
        })
        .run();
      for (const a of f.accounts)
        orm
          .insert(s.accounts)
          .values({ ...a, id: id(a.id) })
          .run();
      for (const g of f.groups)
        orm
          .insert(s.groups)
          .values({ ...g, name: g.id, id: id(g.id) })
          .run();
      for (const c of f.categories)
        orm
          .insert(s.categories)
          .values({
            ...c,
            id: id(c.id),
            groupId: id(c.groupId),
            name: c.id,
            rolloverStartMonth: f.rollovers.find((r) => r.categoryId === c.id)
              ?.startMonth,
          })
          .run();
      for (const b of f.baselines)
        orm
          .insert(s.baselines)
          .values({ ...b, categoryId: id(b.categoryId) })
          .run();
      for (const b of f.overrides)
        orm
          .insert(s.overrides)
          .values({ ...b, categoryId: id(b.categoryId) })
          .run();
      for (const { deleted, ...t } of f.transactions) {
        orm
          .insert(s.transactions)
          .values({
            ...t,
            id: id(t.id),
            categoryId: t.categoryId && id(t.categoryId),
            accountId: id(t.accountId),
            deletedAt: deleted ? step.asOf : null,
            pendingTransactionId:
              t.pendingTransactionId && id(t.pendingTransactionId),
          })
          .run();
        const parts = f.splits.filter((p) => p.transactionId === t.id);
        if (parts.length)
          replaceSplits(
            db,
            id(t.id),
            reconcileSplits(t, parts).map((p) => ({
              ...p,
              id: id(p.id),
              transactionId: id(t.id),
              categoryId: p.categoryId && id(p.categoryId),
            })),
          );
      }
      for (const { skipped, ...o } of f.occurrences) {
        orm
          .insert(s.recurrings)
          .values({ id: id(o.recurringId), name: o.recurringId })
          .onConflictDoNothing()
          .run();
        orm
          .insert(s.occurrences)
          .values({
            ...o,
            id: id(o.id),
            recurringId: id(o.recurringId),
            categoryId: o.categoryId && id(o.categoryId),
            status: skipped
              ? "skipped"
              : o.matchedTransactionId
                ? "matched"
                : "expected",
            matchedTransactionId:
              o.matchedTransactionId && id(o.matchedTransactionId),
          })
          .run();
      }
      for (const h of step.holdings ?? [])
        orm
          .insert(s.holdings)
          .values({ ...h, date: step.asOf, accountId: id(h.accountId) })
          .run();
    }
  expect(db.pragma("foreign_key_check")).toEqual([]);
});

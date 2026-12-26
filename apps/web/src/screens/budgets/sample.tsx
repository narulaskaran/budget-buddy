import { useState } from "react";
import {
  categories,
  budgets,
  monthFigures,
  type CategoryId,
  MONTH,
} from "@/sample/data";
import { notify } from "@/components/ui/toast";
import { state, type Demo } from "../demo";
import { Budgets } from "./view";
export default function Sample(d: Demo) {
  const [enabled, set] = useState(true);
  const f = monthFigures(false);
  const extra = d.example === "awkward" ? 95000 : 0;
  const group = (name: string, keys: CategoryId[]) => {
    const items = keys.map((k) => {
      const spentCents = f.spentIn(k) + (k === "groceries" ? extra : 0);
      const expectedCents = f.expectedIn(k);
      return {
        category: categories[k],
        budgeted: true,
        budgetCents: budgets[k],
        rolloverCents: 0,
        effectiveCents: budgets[k],
        spentCents,
        expectedCents,
        leftCents: budgets[k] - spentCents - expectedCents,
        payoffMonths: null,
        source: "from-now-on" as const,
        nextMonthCents: budgets[k],
        nextChangeMonth: null,
        carry: k === "dining",
        day: 10,
        daysInMonth: 31,
      };
    });
    const spent = items.reduce((s, i) => s + i.spentCents, 0);
    return {
      name,
      id: name,
      excluded: false,
      items,
      spent,
      budgetedSpent: spent,
      limit: items.reduce((s, i) => s + i.budgetCents, 0),
    };
  };
  const groups = [
    group("Everyday", ["groceries", "dining", "transport", "fun"]),
    group("Home & bills", ["rent", "utilities", "subscriptions"]),
  ];
  return (
    <Budgets
      {...state(d)}
      status={d.example === "empty" ? "ready" : state(d).status}
      summary={{
        ...f,
        month: MONTH,
        billsCents: f.expectedCents + f.paidCents,
        freeCents: f.freeCents - extra,
        spentCents: f.spentCents + extra,
      }}
      month={MONTH}
      groups={groups}
      catalog={[]}
      parts={{
        spentCents: f.outCents + extra,
        billsPaidCents: f.paidCents,
        earlierCents: 0,
        toComeCents: f.expectedCents,
        backCents: 0,
        rolledOverCents: 0,
      }}
      uncategorizedCents={0}
      planned={d.example !== "empty"}
      suggestions={groups[0]!.items.map((i) => ({
        category: i.category,
        cents: i.budgetCents,
      }))}
      averagePace={76000}
      average={236000}
      actual={f.outCents + extra}
      enabled={enabled}
      onEnable={set}
      onMonth={() => notify("Sample month")}
      onManage={() => notify("Manage categories")}
      onSave={() => notify("Budget saved")}
      onStart={() => d.retry()}
    />
  );
}

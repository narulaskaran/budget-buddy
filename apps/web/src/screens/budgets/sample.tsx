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
    const items = keys.map((k) => ({
      category: categories[k],
      budgetCents: budgets[k],
      spentCents: f.spentIn(k) + (k === "groceries" ? extra : 0),
      carry: k === "dining",
      day: 10,
      daysInMonth: 31,
    }));
    return {
      name,
      id: name,
      items,
      spent: items.reduce((s, i) => s + i.spentCents, 0),
      limit: items.reduce((s, i) => s + i.budgetCents, 0),
    };
  };
  return (
    <Budgets
      {...state(d)}
      summary={{
        ...f,
        month: MONTH,
        billsCents: f.expectedCents + f.paidCents,
        freeCents: f.freeCents - extra,
        spentCents: f.spentCents + extra,
      }}
      groups={[
        group("Everyday", ["groceries", "dining", "transport", "fun"]),
        group("Home & bills", ["rent", "utilities", "subscriptions"]),
      ]}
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

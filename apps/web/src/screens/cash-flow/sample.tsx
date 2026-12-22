import { useState } from "react";
import { Button } from "@/components/ui/button";
import { notify } from "@/components/ui/toast";
import { categories, inOut, trends, TODAY } from "@/sample/data";
import { state, type Demo } from "../demo";
import { CashFlowView, type CashFlowData, type FlowItem } from "./view";

const start = { from: "2025-10-01", to: TODAY };

function figures(awkward: boolean): CashFlowData {
  const months = inOut.map((m, i) =>
    awkward && i === 5 ? { ...m, outCents: m.outCents + 2400000 } : m,
  );
  const income = months.reduce((sum, m) => sum + m.inCents, 0);
  const spent = months.reduce((sum, m) => sum + m.outCents, 0);
  const search = { from: start.from, to: start.to };
  const item = (
    id: string,
    kind: FlowItem["kind"],
    name: string,
    cents: number,
    rest: Partial<FlowItem> = {},
  ): FlowItem => ({ id, kind, name, cents, search, ...rest });
  const food = 537000;
  const other = spent - 1200000 - food;
  const left = income - spent;
  return {
    incomeCents: income,
    spentCents: spent,
    before: {
      incomeCents: income - 20000,
      spentCents: spent + 104000,
      name: "Apr 1 – Sep 30, 2025",
    },
    items: [
      item("pay", "income", "Pay", income),
      left < 0
        ? item("shortfall", "shortfall", "From savings", -left)
        : item("left", "left", "Left over", left),
      item("total", "total", "Money in", Math.max(income, spent)),
      item("home", "group", "Home", 1200000),
      item("everyday", "group", "Everyday", food + other),
      item("rent", "category", "Rent", 900000, {
        within: "home",
        category: categories.rent,
      }),
      item("power", "category", "Utilities", 300000, {
        within: "home",
        category: categories.subscriptions,
      }),
      item("food", "category", "Groceries", food, {
        within: "everyday",
        category: categories.groceries,
      }),
      item("fun", "category", "Everything else we do together", other, {
        within: "everyday",
        category: categories.fun,
      }),
    ],
    links: [
      { from: "pay", to: "total", cents: income },
      left < 0
        ? { from: "shortfall", to: "total", cents: -left }
        : { from: "total", to: "left", cents: left },
      { from: "total", to: "home", cents: 1200000 },
      { from: "total", to: "everyday", cents: food + other },
      { from: "home", to: "rent", cents: 900000 },
      { from: "home", to: "power", cents: 300000 },
      { from: "everyday", to: "food", cents: food },
      { from: "everyday", to: "fun", cents: other },
    ],
    unansweredOutCents: 0,
    unansweredInCents: 0,
    unansweredSearch: {},
    foreignCount: 0,
    months,
    trends: trends.map((t) => ({
      id: t.category.id,
      name: t.category.name,
      cents: t.cents,
    })),
    chosen: trends.map((t) => t.category.id),
  };
}

const nothing: CashFlowData = {
  ...figures(false),
  items: [],
  links: [],
  months: [],
  trends: [],
};

export default function Sample(d: Demo) {
  const { status, retry } = state(d);
  const [range, setRange] = useState(start);
  const [budget, setBudget] = useState(false);
  const [excluded, setExcluded] = useState(false);
  const all = status === "empty" ? nothing : figures(d.example === "awkward");
  const [chosen, setChosen] = useState(all.chosen);
  return (
    <CashFlowView
      data={
        status === "loading" || status === "failed"
          ? undefined
          : { ...all, chosen }
      }
      failed={status === "failed"}
      retry={retry}
      today={TODAY}
      range={range}
      onRange={setRange}
      budget={budget}
      onBudget={setBudget}
      excluded={excluded}
      onExcluded={setExcluded}
      onChosen={setChosen}
      onPick={(item) => notify("Transactions · " + item.name)}
      onEmpty={<Button onClick={() => setRange(start)}>Reset dates</Button>}
    />
  );
}

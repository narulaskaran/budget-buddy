import { useState } from "react";
import {
  FreeToSpend,
  FreeToSpendSkeleton,
  type FreeToSpendProps,
} from "@/components/free-to-spend";
import { BudgetBar, BudgetBarSkeleton } from "@/components/budget-bar";
import { MoneyAmount } from "@/components/money-amount";
import { Panel, Section } from "@/components/ui/panel";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { MoneyField, Switch, Select } from "@/components/ui/field";
import { PageHeader } from "@/shell/page-header";
import { monthAndYear } from "@/lib/date";
import type { BudgetNumbers } from "@/lib/budget";
import type { Category } from "@/types";
import {
  Content,
  type Status,
  row,
  list,
  meta,
  stack,
  Figure,
} from "../shared";
type Line = BudgetNumbers & {
  category: Category;
  carry: boolean;
  suggestion?: number;
};
type Group = {
  id: string;
  name: string;
  spent: number;
  limit: number;
  items: Line[];
};
export type BudgetProps = Status & {
  summary: FreeToSpendProps;
  groups: Group[];
  average: number;
  actual: number;
  enabled: boolean;
  onEnable: (v: boolean) => void;
  onMonth: (step: number) => void;
  onManage: (id?: string) => void;
  onSave: (
    id: string,
    amount: number,
    scope: string,
    carry: boolean,
    reset: boolean,
  ) => void;
  onStart: () => void;
};
export function Budgets(p: BudgetProps) {
  const [line, open] = useState<Line>();
  return (
    <>
      <PageHeader
        title="Budgets"
        actions={
          <div className={row}>
            <Button
              size="sm"
              aria-label="Previous month"
              onClick={() => p.onMonth(-1)}
            >
              ←
            </Button>
            {monthAndYear(p.summary.month)}
            <Button
              size="sm"
              aria-label="Next month"
              onClick={() => p.onMonth(1)}
            >
              →
            </Button>
          </div>
        }
      />
      <Content
        {...p}
        loading={
          <div className={stack}>
            <FreeToSpendSkeleton />
            {[1, 2, 3].map((i) => (
              <BudgetBarSkeleton key={i} />
            ))}
          </div>
        }
        empty="Give your spending a plan"
        action={
          <Button variant="primary" onClick={p.onStart}>
            Review suggested budgets
          </Button>
        }
      >
        <div className="grid items-start gap-8 lg:grid-cols-[2fr_3fr]">
          <div className={stack}>
            {p.enabled ? (
              <FreeToSpend {...p.summary} />
            ) : (
              <>
                <Figure
                  label="Spent this month"
                  cents={p.actual}
                />
                <Figure label="Monthly average" cents={p.average} />
              </>
            )}
            <Switch
              label="Use budgets"
              hint="Off compares spending with your average and keeps your plan."
              checked={p.enabled}
              onChange={p.onEnable}
            />
            <Button onClick={() => p.onManage()}>
              Organise groups & categories
            </Button>
          </div>
          <div className="grid min-w-0 gap-8">
            {p.groups.map((g) => (
              <Section
                key={g.id}
                title={g.name}
                aside={
                  <>
                    <MoneyAmount cents={g.spent} />
                    {p.enabled && g.limit > 0 && (
                      <>
                        {" "}
                        of <MoneyAmount cents={g.limit} />
                      </>
                    )}
                  </>
                }
                action={
                  <Button
                    variant="quiet"
                    size="sm"
                    onClick={() => p.onManage(g.id)}
                  >
                    Manage
                  </Button>
                }
              >
                <Panel className={list}>
                  {g.items.map((item) => (
                    <button
                      disabled={!p.enabled}
                      key={item.category.id}
                      className="block w-full rounded-control py-4 text-left enabled:hover:bg-hover"
                      onClick={() => open(item)}
                    >
                      {p.enabled ? (
                        <BudgetBar {...item} />
                      ) : (
                        <span className={row}>
                          {item.category.name}
                          <MoneyAmount cents={item.spentCents} />
                        </span>
                      )}
                    </button>
                  ))}
                </Panel>
              </Section>
            ))}
          </div>
        </div>
      </Content>
      <Drawer
        title={line?.category.name ?? "Edit budget"}
        open={!!line}
        onOpenChange={(v) => {
          if (!v) open(undefined);
        }}
      >
        {line && (
          <Edit
            line={line}
            save={(...args) => {
              p.onSave(...args);
              open(undefined);
            }}
          />
        )}
      </Drawer>
    </>
  );
}
function Edit({ line, save }: { line: Line; save: BudgetProps["onSave"] }) {
  const [amount, set] = useState<number | null>(
    line.budgetCents ?? line.suggestion ?? null,
  );
  const [scope, choose] = useState("This month only");
  const [carry, toggle] = useState(line.carry);
  const [reset, clear] = useState(false);
  return (
    <div className={stack}>
      <MoneyField
        label="Monthly budget"
        defaultCents={amount ?? undefined}
        onCents={set}
      />
      <Select
        label="Apply to"
        value={scope}
        options={["This month only", "From now on"].map((value) => ({
          value,
          label: value,
        }))}
        onChange={choose}
      />
      <p className={meta}>
        {scope === "This month only"
          ? "Next month keeps its existing amount."
          : "This becomes the new monthly amount."}
      </p>
      <Switch label="Roll over what’s left" checked={carry} onChange={toggle} />
      <div className={row}>
        From last month{" "}
        <MoneyAmount cents={reset ? 0 : (line.rolloverCents ?? 0)} />
        <Button size="sm" onClick={() => clear(!reset)}>
          {reset ? "Undo reset" : "Reset"}
        </Button>
      </div>
      <Button
        variant="primary"
        disabled={amount === null}
        onClick={() =>
          amount !== null && save(line.category.id, amount, scope, carry, reset)
        }
      >
        Save budget
      </Button>
    </div>
  );
}

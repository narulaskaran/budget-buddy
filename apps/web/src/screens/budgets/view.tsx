import { Organise, type Change } from "./organise";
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
  onManage: (change: Change) => void;
  onSave: (
    id: string,
    amount: number,
    scope: string,
    carry: boolean,
    reset: boolean,
  ) => void;
  onStart: (amounts: Record<string, number>) => void;
};
export function Budgets(p: BudgetProps) {
  const [organise, manage] = useState<string>();
  const [start, begin] = useState(false);
  const suggestions = p.groups
    .flatMap((g) => g.items)
    .filter((i) => i.suggestion !== undefined || i.budgetCents !== null);
  const [amounts, adjust] = useState<Record<string, number | null>>({});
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
          <Button variant="primary" onClick={() => begin(true)}>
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
                <Figure label="Spent this month" cents={p.actual} />
                <Figure label="Monthly average" cents={p.average} />
              </>
            )}
            <Switch
              label="Use budgets"
              hint="Off compares spending with your average and keeps your plan."
              checked={p.enabled}
              onChange={p.onEnable}
            />
            <Button onClick={() => manage(p.groups[0]?.id ?? "")}>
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
                    onClick={() => manage(g.id)}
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
        title="Organise budgets"
        open={organise !== undefined}
        onOpenChange={(v) => {
          if (!v) manage(undefined);
        }}
      >
        {organise !== undefined && (
          <Organise
            groups={p.groups}
            initial={organise}
            apply={(c) => {
              p.onManage(c);
              manage(undefined);
            }}
          />
        )}
      </Drawer>
      <Drawer title="Suggested budgets" open={start} onOpenChange={begin}>
        <div className={stack}>
          {suggestions.map((i) => (
            <MoneyField
              key={i.category.id}
              label={i.category.name}
              defaultCents={
                amounts[i.category.id] ??
                i.suggestion ??
                i.budgetCents ??
                undefined
              }
              onCents={(n) => adjust({ ...amounts, [i.category.id]: n })}
            />
          ))}
          <Button
            variant="primary"
            disabled={suggestions.some((i) => amounts[i.category.id] === null)}
            onClick={() => {
              p.onStart(
                Object.fromEntries(
                  suggestions.map((i) => [
                    i.category.id,
                    amounts[i.category.id] ??
                      i.suggestion ??
                      i.budgetCents ??
                      0,
                  ]),
                ),
              );
              begin(false);
            }}
          >
            Apply budgets
          </Button>
        </div>
      </Drawer>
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

import { monthList } from "@/components/spent-so-far";
import { usePhone } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import { Link } from "@tanstack/react-router";
import { useRef, useState, type ReactNode } from "react";
import { Organise, type Change } from "./organise";
import { MonthSum, type MonthSumProps } from "./month-sum";
import type { Group } from "./data";
import {
  FreeToSpend,
  FreeToSpendSkeleton,
  type FreeToSpendProps,
} from "@/components/free-to-spend";
import { BudgetBar, BudgetBarSkeleton } from "@/components/budget-bar";
import { CategoryMark } from "@/components/category";
import { MoneyAmount } from "@/components/money-amount";
import { Panel, Rows, Section } from "@/components/ui/panel";
import { Statement } from "@/components/statement";
import { Button, buttonClass, IconButton } from "@/components/ui/button";
import { ChevronLeftIcon, ChevronRightIcon } from "@/components/icons";
import { Drawer } from "@/components/ui/drawer";
import { EmptyState } from "@/components/ui/states";
import { MoneyField, Switch } from "@/components/ui/field";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { BudgetsArt } from "@/shell/art";
import { PageHeader } from "@/shell/page-header";
import { monthAndYear, monthName } from "@/lib/date";
import { budgetStatus } from "@/lib/budget";
import { addMonths } from "@/lib/months";
import type { Category } from "@/types";
import { Content, type Status, row, meta, stack, Figure } from "../shared";

export type Line = {
  category: Category;
  budgeted: boolean;
  /** This month's budget before rollover. */
  budgetCents: number;
  rolloverCents: number;
  effectiveCents: number;
  spentCents: number;
  /** The part of it that was bills. */
  billsPaidCents?: number;
  /** Bills to come less paybacks expected. */
  expectedCents: number;
  leftCents: number;
  payoffMonths: number | null;
  source: "this-month" | "from-now-on" | null;
  /** What next month starts from, or null with no budget then. */
  nextMonthCents: number | null;
  nextChangeMonth: string | null;
  carry: boolean;
  day: number;
  daysInMonth: number;
};

export type GroupLines = {
  id: string;
  name: string;
  excluded: boolean;
  /** Spent in the budgeted categories, to set against `limit`. */
  budgetedSpent: number;
  spent: number;
  limit: number;
  items: Line[];
};

export type Suggestion = { category: Category; cents: number };

export type Save = {
  id: string;
  amountCents?: number;
  scope?: "this-month" | "from-now-on";
  rollover?: "on" | "off" | "reset";
};

export type BudgetProps = Status & {
  month: string;
  /** Null when no budget applies: budgeting off, or nothing budgeted. */
  summary: FreeToSpendProps | null;
  /** What the sum beside the figure needs that the figure does not. */
  parts: Pick<
    MonthSumProps,
    "spentCents" | "toComeCents" | "backCents" | "rolledOverCents"
  > | null;
  groups: GroupLines[];
  uncategorizedCents: number;
  /** Any budget ever set. Before that the screen offers some. */
  planned: boolean;
  suggestions: Suggestion[];
  averageMonths: string[];
  closed: boolean;
  average: number | null;
  averagePace: number | null;
  actual: number;
  /** Every group and category, excluded ones included. */
  catalog: Group[];
  enabled: boolean;
  onEnable: (v: boolean) => void;
  onMonth: (step: number) => void;
  onManage: (change: Change) => void;
  onSave: (save: Save) => void;
  onStart: (amounts: Record<string, number>) => void;
  /** What was spent under a category this month, above its amount. */
  activity?: (line: Line) => ReactNode;
};

/** Has an amount to measure against: its own, or one carried over. */
const planned = (line: Line) => line.budgeted || line.rolloverCents !== 0;
const shown = (line: Line, enabled: boolean) =>
  enabled ? planned(line) : line.spentCents !== 0;
/** Over its budget, or close to it. */
const pressed = (line: Line) =>
  planned(line) && ["over", "near"].includes(budgetStatus(line).status);

export function Budgets(p: BudgetProps) {
  const [organise, manage] = useState<string>();
  const [start, begin] = useState(false);
  const [editing, open] = useState<string>();
  const [only, narrow] = useState<"all" | "pressed">("all");
  const lines = p.groups.flatMap((g) => g.items);
  const line = lines.find((i) => i.category.id === editing);
  const unbudgeted = lines.filter((i) => !planned(i) && i.spentCents !== 0);
  const first = !p.planned && p.enabled;
  const offer = p.suggestions.length > 0;
  const groups = p.groups.filter((g) =>
    g.items.some((i) => shown(i, p.enabled)),
  );
  const phone = usePhone();
  const all = useRef<HTMLDivElement>(null);
  const attention = p.enabled ? lines.filter(pressed) : [];
  const pressing = attention.length;
  const preview = pressing > 0 && only === "all";
  const urgent = preview
    ? [
        ...attention.filter((i) => i.leftCents < 0),
        ...attention.filter((i) => i.leftCents >= 0),
      ].slice(0, 2)
    : [];
  // Once nothing is pressed any more, the whole list is back.
  const few = only === "pressed" && pressing > 0;
  const listed = (i: Line) => shown(i, p.enabled) && (!few || pressed(i));
  // Before there is any spending the invitation has the page to itself.
  const alone =
    first && !groups.length && !unbudgeted.length && p.uncategorizedCents === 0;
  return (
    <>
      <PageHeader
        title="Budgets"
        actions={
          <div className="flex flex-wrap items-center justify-between gap-2 max-md:w-full">
            <div className="flex items-center">
              <IconButton
                label="Previous month"
                disabled={!p.month}
                onClick={() => p.onMonth(-1)}
              >
                <ChevronLeftIcon />
              </IconButton>
              <span className="min-w-30 text-center font-medium" role="status">
                {p.month ? monthAndYear(p.month) : ""}
              </span>
              <IconButton
                label="Next month"
                disabled={!p.month}
                onClick={() => p.onMonth(1)}
              >
                <ChevronRightIcon />
              </IconButton>
            </div>
            <Button
              size="sm"
              onClick={() => manage(groups[0]?.id ?? p.catalog[0]?.id ?? "")}
            >
              Organize
            </Button>
          </div>
        }
      />
      <Content {...p} loading={<Loading />} empty="Give your spending a plan">
        <div className="grid min-w-0 gap-6">
          {first && (
            <Panel className={alone ? "md:py-6" : "px-4 py-6 md:px-6"}>
              <EmptyState
                art={alone && <BudgetsArt />}
                title="Give your spending a plan"
                actions={
                  offer ? (
                    <Button variant="primary" onClick={() => begin(true)}>
                      Review suggested budgets
                    </Button>
                  ) : undefined
                }
              >
                {offer
                  ? "We can suggest amounts from your last months. Change any of them; nothing is set until you apply."
                  : "Give a category a budget and we’ll pace it for you."}
              </EmptyState>
            </Panel>
          )}
          {!alone && (
            <Statement aria-label="The month">
              {!p.enabled || !p.summary || !p.parts ? (
                <div className="flex flex-wrap items-end gap-x-12 gap-y-3">
                  <Figure
                    label={p.month ? `Spent in ${monthName(p.month)}` : "Spent"}
                    cents={p.actual}
                  />
                  <Figure
                    label={
                      p.averageMonths.length
                        ? `${p.averageMonths.length}-month average · ${monthList(p.averageMonths)}`
                        : "Monthly average"
                    }
                    cents={p.average}
                  />
                  <p className={cn(meta, "basis-64 grow")}>
                    {p.average === null ? (
                      "There isn’t a full month of history to compare with yet."
                    ) : p.closed ? (
                      p.actual === p.average ? (
                        "Exactly average."
                      ) : (
                        <>
                          <MoneyAmount cents={Math.abs(p.actual - p.average)} />{" "}
                          {p.actual > p.average ? "above" : "below"} average.
                        </>
                      )
                    ) : (
                      <>
                        By this point in the month you’d usually have spent{" "}
                        <MoneyAmount cents={p.averagePace} />.
                      </>
                    )}
                  </p>
                </div>
              ) : (
                <FreeToSpend
                  {...p.summary}
                  sum={
                    <MonthSum
                      {...p.parts}
                      month={p.summary.month}
                      done={p.summary.daysLeft === 0}
                      budgetCents={p.summary.budgetCents}
                      freeCents={p.summary.freeCents}
                    />
                  }
                />
              )}
            </Statement>
          )}
          {preview && (
            <Section
              title={`Needs a look · ${pressing}`}
              action={
                phone && (
                  <Button
                    variant="quiet"
                    size="sm"
                    className="text-accent-ink"
                    onClick={() => {
                      all.current?.focus({ preventScroll: true });
                      all.current?.scrollIntoView({ block: "start" });
                    }}
                  >
                    All budgets ↓
                  </Button>
                )
              }
            >
              <Rows className="divide-y divide-line border-b border-line">
                {urgent.map((item) => (
                  <button
                    type="button"
                    key={item.category.id}
                    className="open-row block w-full py-3 text-left"
                    onClick={() => open(item.category.id)}
                  >
                    <BudgetBar {...item} />
                  </button>
                ))}
              </Rows>
              {phone && pressing > urgent.length && (
                <Button
                  variant="quiet"
                  className="text-accent-ink"
                  onClick={() => narrow("pressed")}
                >
                  View all {pressing} flagged budgets
                </Button>
              )}
            </Section>
          )}
          <div
            ref={all}
            tabIndex={-1}
            className="grid min-w-0 scroll-mt-16 gap-6"
          >
            {pressing > 0 && (!phone || !preview) && (
              <div>
                <SegmentedControl
                  label="Show"
                  value={few ? "pressed" : "all"}
                  onChange={narrow}
                  options={[
                    { value: "all", label: "All budgets" },
                    { value: "pressed", label: `Needs a look · ${pressing}` },
                  ]}
                />
              </div>
            )}
            {!few &&
              p.enabled &&
              (unbudgeted.length > 0 || p.uncategorizedCents !== 0) && (
                <Section title="Without a budget">
                  <Rows className="divide-y divide-line border-b border-b-line">
                    {unbudgeted.map((item) => (
                      <div
                        key={item.category.id}
                        data-unbudgeted={item.category.id}
                        className="flex min-h-13 items-center gap-3 py-1.5"
                      >
                        <CategoryMark category={item.category} size="sm" />
                        <span className="line-clamp-2 min-w-0 flex-1 font-medium break-words">
                          {item.category.name}
                        </span>
                        <MoneyAmount
                          cents={item.spentCents}
                          className="font-semibold"
                        />
                        <Button
                          size="sm"
                          aria-label={`Set a budget for ${item.category.name}`}
                          onClick={() => open(item.category.id)}
                        >
                          Set budget
                        </Button>
                      </div>
                    ))}
                    {p.uncategorizedCents !== 0 && (
                      <div className="flex min-h-13 items-center gap-3 py-1.5">
                        <CategoryMark category={null} size="sm" />
                        <span className="min-w-0 flex-1 font-medium">
                          Uncategorized
                        </span>
                        <MoneyAmount
                          cents={p.uncategorizedCents}
                          className="font-semibold"
                        />
                        <Link
                          to="/transactions"
                          className={buttonClass({ size: "sm" })}
                        >
                          Sort
                        </Link>
                      </div>
                    )}
                  </Rows>
                </Section>
              )}
            {groups
              .filter((g) => g.items.some(listed))
              .map((g) => (
                <Section
                  key={g.id}
                  title={g.name}
                  aside={
                    <span data-group={g.id}>
                      <MoneyAmount
                        cents={p.enabled ? g.budgetedSpent : g.spent}
                        display="auto"
                      />
                      {p.enabled && (
                        <>
                          {" "}
                          of <MoneyAmount cents={g.limit} display="auto" />
                        </>
                      )}
                    </span>
                  }
                  action={
                    <Button
                      variant="quiet"
                      size="sm"
                      className="-mr-3"
                      aria-label={`Manage ${g.name}`}
                      onClick={() => manage(g.id)}
                    >
                      Manage
                    </Button>
                  }
                >
                  <Rows className="@container border-b border-b-line">
                    {g.items.filter(listed).map((item) => (
                      <button
                        type="button"
                        disabled={!p.enabled}
                        key={item.category.id}
                        data-line={item.category.id}
                        className="open-row block w-full py-3 text-left not-first:border-t not-first:border-line enabled:cursor-pointer disabled:after:hidden @min-[40rem]:py-2"
                        onClick={() => open(item.category.id)}
                      >
                        {p.enabled ? (
                          <BudgetBar {...item} />
                        ) : (
                          <span className="flex items-center gap-2.5">
                            <CategoryMark category={item.category} size="sm" />
                            <span className="min-w-0 flex-1 font-medium break-words">
                              {item.category.name}
                            </span>
                            <MoneyAmount cents={item.spentCents} />
                          </span>
                        )}
                      </button>
                    ))}
                  </Rows>
                </Section>
              ))}
          </div>
          {/* Touched once a year, so under everything that is read daily. */}
          <div className="max-w-xl border-t border-line pt-5">
            <Switch
              label="Use budgets"
              hint="Off compares spending with your average and keeps your plan."
              checked={p.enabled}
              onChange={p.onEnable}
            />
          </div>
        </div>
      </Content>
      <Drawer
        title="Organize budgets"
        open={organise !== undefined}
        onOpenChange={(v) => {
          if (!v) manage(undefined);
        }}
      >
        {organise !== undefined && (
          <Organise
            month={p.month}
            groups={p.catalog}
            lines={lines}
            initial={organise}
            apply={p.onManage}
            close={() => manage(undefined)}
            budget={(id) => {
              manage(undefined);
              open(id);
            }}
          />
        )}
      </Drawer>
      <Drawer title="Suggested budgets" open={start} onOpenChange={begin}>
        {start && (
          <Suggest
            month={p.month}
            suggestions={p.suggestions}
            apply={(amounts) => {
              p.onStart(amounts);
              begin(false);
            }}
          />
        )}
      </Drawer>
      <Drawer
        title={line?.category.name ?? "Edit budget"}
        open={!!line}
        onOpenChange={(v) => {
          if (!v) open(undefined);
        }}
      >
        {line && (
          <div className="grid gap-6">
            {p.activity?.(line)}
            <Edit
              key={line.category.id}
              month={p.month}
              line={line}
              save={(s) => {
                p.onSave(s);
                open(undefined);
              }}
            />
          </div>
        )}
      </Drawer>
    </>
  );
}

function Loading() {
  return (
    <div role="status" aria-label="Loading" className="grid min-w-0 gap-6">
      <Statement aria-hidden>
        <FreeToSpendSkeleton wide />
      </Statement>
      {[1, 2].map((group) => (
        <div key={group} className="grid gap-3">
          <Skeleton className="h-6 w-40" />
          <Rows className="@container divide-y divide-line">
            {[1, 2, 3].map((i) => (
              <div key={i} className="py-3 @min-[40rem]:py-2">
                <BudgetBarSkeleton />
              </div>
            ))}
          </Rows>
        </div>
      ))}
    </div>
  );
}

function Suggest({
  month,
  suggestions,
  apply,
}: {
  month: string;
  suggestions: Suggestion[];
  apply: (amounts: Record<string, number>) => void;
}) {
  // Null once a suggestion is blanked, "unreadable" while it isn't an amount.
  const [amounts, adjust] = useState<
    Record<string, number | null | "unreadable">
  >({});
  const all = suggestions.map(({ category, cents }) => {
    const typed = amounts[category.id];
    return [category.id, typed === undefined ? cents : typed] as const;
  });
  const set = all.filter(
    (one): one is readonly [string, number] => typeof one[1] === "number",
  );
  const unreadable = all.some(([, amount]) => amount === "unreadable");
  return (
    <div className={stack}>
      <p className={meta}>
        Averages of your recent months. Each becomes the monthly amount from{" "}
        {monthName(month)} on. Leave one blank to skip it.
      </p>
      {suggestions.map((s) => (
        <MoneyField
          key={s.category.id}
          label={s.category.name}
          defaultCents={s.cents}
          onCents={(n, invalid) =>
            adjust((old) => ({
              ...old,
              [s.category.id]: invalid ? "unreadable" : n,
            }))
          }
        />
      ))}
      <Button
        variant="primary"
        disabled={unreadable || set.length === 0}
        onClick={() => apply(Object.fromEntries(set))}
      >
        Apply budgets
      </Button>
    </div>
  );
}

function Edit({
  month,
  line,
  save,
}: {
  month: string;
  line: Line;
  save: (s: Save) => void;
}) {
  const [amount, set] = useState<number | null>(
    line.budgeted ? line.budgetCents : null,
  );
  const [scope, choose] = useState<"this-month" | "from-now-on">("this-month");
  const [carry, toggle] = useState(line.carry);
  const [reset, clear] = useState(false);
  const changed =
    amount !== null &&
    (!line.budgeted || amount !== line.budgetCents || scope === "from-now-on");
  const rollover =
    carry !== line.carry
      ? carry
        ? ("on" as const)
        : ("off" as const)
      : reset
        ? ("reset" as const)
        : undefined;
  const following = monthName(addMonths(month, 1));
  const before = monthName(addMonths(month, -1));
  const ready = changed || !!rollover;
  return (
    <form
      className={stack}
      onSubmit={(event) => {
        event.preventDefault();
        if (ready)
          save({
            id: line.category.id,
            ...(changed ? { amountCents: amount, scope } : {}),
            rollover,
          });
      }}
    >
      <MoneyField
        label="Monthly budget"
        defaultCents={line.budgeted ? line.budgetCents : undefined}
        onCents={set}
      />
      <div className="grid gap-2">
        <SegmentedControl
          label="Apply to"
          value={scope}
          onChange={choose}
          options={[
            { value: "this-month", label: "This month only" },
            { value: "from-now-on", label: "From now on" },
          ]}
        />
        <p className={meta} data-scope-hint="">
          {scope === "this-month" ? (
            <>
              Only {monthName(month)} changes. {following}{" "}
              {line.nextMonthCents === null ? (
                "has no budget."
              ) : (
                <>
                  stays at <MoneyAmount cents={line.nextMonthCents} />.
                </>
              )}
            </>
          ) : (
            <>
              {line.source === "this-month" ? (
                <>
                  {monthName(month)} keeps its own{" "}
                  <MoneyAmount cents={line.budgetCents} />. The new amount
                  starts in {following}.
                </>
              ) : (
                `${monthName(month)} and every month after use this amount.`
              )}
              {line.nextChangeMonth &&
                ` From ${monthAndYear(line.nextChangeMonth)}, the amount already set for then applies.`}
            </>
          )}
        </p>
      </div>
      <Switch
        label="Roll over what’s left"
        hint="Unspent money moves to next month. So does overspending."
        checked={carry}
        onChange={(v) => {
          toggle(v);
          clear(false);
        }}
      />
      <dl
        aria-label="Where this month’s amount comes from"
        className="grid gap-1.5 border-y border-line py-3 text-small"
      >
        <div className={row}>
          <dt>
            {line.source === "this-month"
              ? `Set for ${monthName(month)} only`
              : "Monthly budget"}
          </dt>
          <dd>
            <MoneyAmount cents={line.budgetCents} />
          </dd>
        </div>
        {line.carry && (
          <div className={row}>
            <dt>Rolled over from {before}</dt>
            <dd>
              <MoneyAmount cents={line.rolloverCents} kind="delta" />
            </dd>
          </div>
        )}
        <div className={`${row} font-semibold`}>
          <dt>Available in {monthName(month)}</dt>
          <dd>
            <MoneyAmount cents={line.effectiveCents} />
          </dd>
        </div>
      </dl>
      {line.carry && carry && line.rolloverCents !== 0 && (
        <div className={row}>
          <span className={meta}>
            {reset
              ? "Saving drops what was carried over."
              : "Start again without the carried amount?"}
          </span>
          <Button size="sm" onClick={() => clear(!reset)}>
            {reset ? "Keep it" : "Reset rollover"}
          </Button>
        </div>
      )}
      <Button type="submit" variant="primary" disabled={!ready}>
        Save budget
      </Button>
    </form>
  );
}

// Overview as drawn: the sample and the real screen both come here, each with
// its own figures. Without data it holds the page's shape.
import { Link, type LinkProps } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { PaceChart } from "@/charts/pace-chart";
import { BackupWarning, type BackupTrouble } from "@/components/backup-warning";
import { MissedCharges, type MissedCharge } from "@/components/missed-charges";
import { BudgetBar, BudgetBarSkeleton } from "@/components/budget-bar";
import {
  ConnectionWarning,
  type BankTrouble,
} from "@/components/connection-warning";
import {
  FreeToSpend,
  FreeToSpendSkeleton,
  type FreeToSpendProps,
} from "@/components/free-to-spend";
import {
  AlertIcon,
  ArrowUpIcon,
  CheckIcon,
  RecurringIcon,
} from "@/components/icons";
import { MoneyAmount } from "@/components/money-amount";
import { MonthFlow, MonthFlowSkeleton } from "@/components/month-flow";
import {
  ReviewList,
  ReviewListSkeleton,
  type Answer,
  type ReviewItem,
} from "@/components/review-list";
import { SpentSoFar } from "@/components/spent-so-far";
import { buttonClass } from "@/components/ui/button";
import { Panel, Section } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import {
  UpcomingList,
  UpcomingListSkeleton,
  type UpcomingBill,
} from "@/components/upcoming-list";
import { isTouch, type BudgetNumbers } from "@/lib/budget";
import { longDate, monthName, relativeDay, shortDate } from "@/lib/date";
import { formatMoney } from "@/lib/money";
import { monthDates } from "@/lib/months";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/shell/page-header";
import type { Category } from "@/types";

const REVIEW_ROWS = 4;
const BUDGET_ROWS = 4;
const BILL_ROWS = 5;

export interface Odd {
  rule: "large-charge" | "new-recurring" | "price-rise" | "category-high";
  why: string;
  date: string;
  transactionId: string | null;
  recurringId: string | null;
  categoryId: string | null;
}

export interface OverviewData {
  today: string;
  month: string;
  day: number;
  daysInMonth: number;
  /** Null until there is a budget. */
  free: Pick<
    FreeToSpendProps,
    "freeCents" | "budgetCents" | "billsCents" | "spentCents" | "daysLeft"
  > | null;
  /** Spent by today, bills aside, and the pace to hold it against. */
  spentToDateCents: number;
  paceCents: number | null;
  spentByDay: number[];
  /** The pace each day; null when there is nothing to compare with. */
  paceByDay: number[] | null;
  /** Where the month is heading, and the months that says so from. */
  projection: { totalCents: number; months: string[] } | null;
  /** The whole month's pace. */
  allowanceCents: number | null;
  averageCents: number | null;
  averageMonths: string[];
  unbudgetedCents: number;
  unansweredOutCents: number;
  unansweredInCents: number;
  otherCurrencies: boolean;
  review: ReviewItem[];
  reviewCount: number;
  incomeCents: number;
  outCents: number;
  budgets: (BudgetNumbers & { category: Category })[];
  bills: UpcomingBill[];
  expectedCents: number;
  unusual: Odd[];
  banks: BankTrouble[];
  backups: BackupTrouble | null;
  /** Scheduled charges that never reached the bank. */
  missed: MissedCharge[];
}

const upFirst = (text: string) =>
  text.replace(/^./, (first) => first.toUpperCase());

/** What the dotted line says, and what it takes the days left to be like. */
export function projectionWords(
  { totalCents, months }: { totalCents: number; months: string[] },
  lastDay: string,
): string {
  const first = months[0];
  const last = months.at(-1);
  const like = !first
    ? "the days so far"
    : first === last
      ? monthName(first)
      : `${monthName(first)} to ${monthName(last!)}`;
  return `Dotted: heading for ${formatMoney(totalCents, "balance", "auto")} by ${shortDate(lastDay)}, if the days left go like ${like}.`;
}

/** One honest remark. "A touch" only when the gap is small. */
export function paceRemark(data: OverviewData): string {
  if (data.paceCents === null) return "";
  const gap = data.spentToDateCents - data.paceCents;
  const pace = data.free ? "pace" : "your usual";
  if (gap === 0) return `Right on ${pace}`;
  const small = isTouch(gap, data.allowanceCents);
  return upFirst(
    `${small ? "a touch " : ""}${gap > 0 ? (data.free ? "ahead of" : "above") : "under"} ${pace}, by ${formatMoney(Math.abs(gap))}`,
  );
}

const seeAll = (to: LinkProps, what: string) => (
  <Link
    {...to}
    aria-label={`See all ${what}`}
    className={cn(buttonClass({ variant: "quiet", size: "sm" }), "-mr-3")}
  >
    See all
  </Link>
);

const oddIcons = {
  "large-charge": ArrowUpIcon,
  "new-recurring": RecurringIcon,
  "price-rise": ArrowUpIcon,
  "category-high": AlertIcon,
};

function Unusual({ data }: { data: OverviewData }) {
  return (
    <Panel className="py-1">
      <ul>
        {data.unusual.map((odd) => {
          const Icon = oddIcons[odd.rule];
          const link: LinkProps = odd.transactionId
            ? { to: "/transactions/$id", params: { id: odd.transactionId } }
            : odd.recurringId
              ? { to: "/recurring/$id", params: { id: odd.recurringId } }
              : {
                  to: "/transactions",
                  search: {
                    ...monthDates(data.month),
                    categories: odd.categoryId ?? "none",
                  },
                };
          return (
            <li
              key={odd.why}
              className="relative flex items-center gap-3 border-b border-line px-4 py-3 last:border-0 md:px-5"
            >
              <span
                aria-hidden="true"
                className="flex size-10 shrink-0 items-center justify-center rounded-full bg-warn-wash text-warn"
              >
                <Icon width="18" height="18" />
              </span>
              <span className="min-w-0 flex-1">
                <Link
                  {...link}
                  className="tabular before:absolute before:inset-0 before:rounded-control hover:underline"
                >
                  {odd.why}
                </Link>
                {odd.rule !== "category-high" && (
                  <span className="block text-small text-ink-3">
                    {relativeDay(odd.date, data.today)}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

/** What the big number leaves out or takes in, said only when it matters. */
function Notes({ data }: { data: OverviewData }) {
  const link =
    "font-medium text-ink underline decoration-line-strong underline-offset-4 hover:decoration-current";
  const notes: [string, ReactNode][] = [];
  const { unansweredOutCents: out, unansweredInCents: back } = data;
  if (out || back)
    notes.push([
      "unanswered",
      <>
        <Link
          to="/transactions"
          search={{ needsReview: "1", types: "transfer" }}
          className={link}
        >
          {[out && `${formatMoney(out)} out`, back && `${formatMoney(back)} in`]
            .filter(Boolean)
            .join(" and ")}
        </Link>{" "}
        isn’t counted until you say if it’s a transfer.
      </>,
    ]);
  if (data.free && data.unbudgetedCents > 0)
    notes.push([
      "unbudgeted",
      <>
        <Link to="/budgets" className={link}>
          {formatMoney(data.unbudgetedCents)}
        </Link>{" "}
        went to things with no budget.
      </>,
    ]);
  if (data.otherCurrencies)
    notes.push([
      "currencies",
      <>
        <Link to="/accounts" className={link}>
          Accounts in other currencies
        </Link>{" "}
        are left out.
      </>,
    ]);
  if (!notes.length) return null;
  return (
    <ul
      data-slot="notes"
      className="mt-3 flex flex-col gap-1 px-5 text-small text-ink-2 md:px-7"
    >
      {notes.map(([key, note]) => (
        <li key={key}>{note}</li>
      ))}
    </ul>
  );
}

function Calm({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-4">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-good-wash text-good">
        <CheckIcon width="22" height="22" strokeWidth="2.4" />
      </span>
      <div>
        <p className="text-heading">{title}</p>
        <p className="text-small text-ink-3">{children}</p>
      </div>
    </div>
  );
}

function Budgets({ data }: { data: OverviewData }) {
  if (!data.free)
    return (
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 flex-1 basis-48">
          <p className="text-heading">No budgets in use</p>
          <p className="text-small text-ink-3">
            Pick a few categories and this page will say what’s free to spend.
          </p>
        </div>
        <Link to="/budgets" className={buttonClass({ size: "sm" })}>
          Set a budget
        </Link>
      </div>
    );
  if (!data.budgets.length)
    return (
      <Calm title="Everything has room">
        No budget is near its end this month.
      </Calm>
    );
  return data.budgets.slice(0, BUDGET_ROWS).map((budget) => (
    <div key={budget.category.id} className="group relative">
      <BudgetBar {...budget} />
      <Link
        to="/transactions"
        search={{ ...monthDates(data.month), categories: budget.category.id }}
        aria-label={`See ${budget.category.name} this month`}
        className="absolute -inset-2 rounded-control"
      />
    </div>
  ));
}

export function OverviewView({
  data,
  today,
  failed,
  retry,
  onAnswer,
  onOpen,
  linked = false,
  banner,
}: {
  /** Undefined while it loads. */
  data: OverviewData | undefined;
  /** Known before the rest on the sample, so the header never waits. */
  today?: string;
  failed: boolean;
  retry: () => void;
  onAnswer: (item: ReviewItem, answer: Answer) => void;
  onOpen?: (item: ReviewItem) => void;
  /** Leads each part to its screen. The sample leads nowhere. */
  linked?: boolean;
  banner?: ReactNode;
}) {
  const day = data?.today ?? today;
  const month = data && monthDates(data.month);
  const spent: LinkProps | undefined =
    linked && month
      ? { to: "/transactions", search: { ...month, types: "regular" } }
      : undefined;
  const remark = data && paceRemark(data);
  const gap = data ? data.spentToDateCents - (data.paceCents ?? Infinity) : 0;
  const ahead = gap > 0 && !isTouch(gap, data?.allowanceCents ?? null);
  return (
    <>
      {banner}
      <PageHeader
        title="Overview"
        aside={
          day ? (
            longDate(day)
          ) : failed ? undefined : (
            <Skeleton className="inline-block h-4 w-40 align-middle" />
          )
        }
      />
      {failed ? (
        <Panel>
          <ErrorState title="Couldn’t load your month" onRetry={retry}>
            Your data is fine. Try again in a moment.
          </ErrorState>
        </Panel>
      ) : (
        <div className="flex flex-col gap-10 lg:gap-12">
          <section
            aria-label={
              data && !data.free
                ? "Spending against your average"
                : "Free to spend and pace"
            }
            data-slot="answer"
            className="grid gap-4 lg:gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]"
          >
            <div data-slot="free" className="flex min-w-0 flex-col">
              {!data ? (
                <FreeToSpendSkeleton className="flex-1" />
              ) : data.free ? (
                <FreeToSpend
                  month={data.month}
                  {...data.free}
                  ahead={ahead}
                  className="flex-1"
                  links={
                    spent && {
                      budgeted: { to: "/budgets" },
                      bills: { to: "/recurring" },
                      spent,
                    }
                  }
                />
              ) : (
                <SpentSoFar
                  month={data.month}
                  spentCents={data.spentToDateCents}
                  usualByNowCents={data.paceCents}
                  averageCents={data.averageCents}
                  averageMonths={data.averageMonths}
                  spent={spent}
                  className="flex-1"
                />
              )}
              {data && linked && <Notes data={data} />}
            </div>
            <Panel className="min-w-0 p-5 md:p-7" data-slot="pace">
              <div className="flex min-h-6 flex-wrap items-baseline justify-between gap-x-4">
                <h2 className="text-body font-medium text-ink-2">
                  Spending pace, bills aside
                </h2>
                {data ? (
                  remark && <p className="text-aside text-ink-2">{remark}</p>
                ) : (
                  // In a line of the same type, so it wraps where the remark will.
                  <p className="text-aside">
                    <Skeleton className="inline-block h-4 w-64 align-middle" />
                  </p>
                )}
              </div>
              {data ? (
                <>
                  <PaceChart
                    month={data.month}
                    daysInMonth={data.daysInMonth}
                    spentCents={data.spentByDay}
                    allowanceCents={data.allowanceCents}
                    paceCents={data.paceByDay ?? undefined}
                    paceName={data.free ? "Even pace" : "Usual pace"}
                    projectedCents={data.projection?.totalCents}
                    height={224}
                  />
                  {data.projection && (
                    <p
                      data-projection=""
                      className="mt-1 text-small text-ink-3"
                    >
                      {projectionWords(
                        data.projection,
                        monthDates(data.month).to,
                      )}
                    </p>
                  )}
                </>
              ) : (
                <>
                  <div className="pb-11 md:pb-8">
                    <Skeleton className="h-56 rounded-control" />
                  </div>
                  {/* Room for the projection, wrapping where it will. */}
                  <p aria-hidden className="invisible mt-1 text-small">
                    {projectionWords(
                      {
                        totalCents: 200000,
                        months: ["2026-01", "2026-03"],
                      },
                      "2026-03-31",
                    )}
                  </p>
                </>
              )}
            </Panel>
          </section>

          {data &&
            (data.banks.length > 0 ||
              data.backups ||
              data.missed.length > 0) && (
              <div className="flex flex-col gap-3">
                <MissedCharges charges={data.missed} />
                <ConnectionWarning banks={data.banks} />
                {data.backups && (
                  <BackupWarning trouble={data.backups} linkToSettings />
                )}
              </div>
            )}

          {/* On a phone the columns dissolve and `order` sets the reading order. */}
          <div className="flex flex-col gap-10 lg:grid lg:grid-cols-[minmax(0,7fr)_minmax(20rem,5fr)] lg:items-start lg:gap-x-8">
            <div className="contents lg:flex lg:min-w-0 lg:flex-col lg:gap-10">
              <Section
                title="To review"
                aside={
                  data && data.reviewCount > 0
                    ? `${data.reviewCount.toLocaleString("en-US")} to look at`
                    : undefined
                }
                action={
                  linked &&
                  seeAll(
                    { to: "/transactions", search: { needsReview: "1" } },
                    "to review",
                  )
                }
              >
                <div data-slot="review">
                  {data ? (
                    <ReviewList
                      items={data.review.slice(0, REVIEW_ROWS)}
                      today={data.today}
                      onAnswer={onAnswer}
                      onOpen={onOpen}
                    />
                  ) : (
                    <ReviewListSkeleton />
                  )}
                </div>
              </Section>
              <Section
                title="This month so far"
                className="max-lg:order-1"
                action={linked && seeAll({ to: "/cash-flow" }, "cash flow")}
              >
                <div data-slot="flow">
                  {data ? (
                    <MonthFlow
                      inCents={data.incomeCents}
                      outCents={data.outCents}
                    />
                  ) : (
                    <MonthFlowSkeleton />
                  )}
                </div>
              </Section>
            </div>
            <div className="contents lg:flex lg:min-w-0 lg:flex-col lg:gap-10">
              <Section
                title="Budgets under pressure"
                action={linked && seeAll({ to: "/budgets" }, "budgets")}
              >
                <Panel
                  data-slot="budgets"
                  className="flex flex-col gap-5 p-4 md:p-5"
                >
                  {!data ? (
                    [0, 1, 2].map((i) => <BudgetBarSkeleton key={i} />)
                  ) : linked ? (
                    <Budgets data={data} />
                  ) : (
                    data.budgets.map((budget) => (
                      <BudgetBar key={budget.category.id} {...budget} />
                    ))
                  )}
                </Panel>
              </Section>
              <Section
                title="Coming up"
                aside={
                  data && data.bills.length > 0 ? (
                    <>
                      <MoneyAmount
                        cents={Math.abs(data.expectedCents)}
                        display="auto"
                      />{" "}
                      {data.expectedCents < 0 ? "coming back" : "still to pay"}
                    </>
                  ) : undefined
                }
                action={
                  linked && seeAll({ to: "/recurring" }, "recurring bills")
                }
              >
                <div data-slot="upcoming">
                  {data ? (
                    <UpcomingList
                      bills={data.bills.slice(0, BILL_ROWS)}
                      today={data.today}
                    />
                  ) : (
                    <UpcomingListSkeleton />
                  )}
                </div>
              </Section>
              {data && data.unusual.length > 0 && (
                <Section title="Out of the ordinary" className="max-lg:order-2">
                  <div data-slot="unusual">
                    <Unusual data={data} />
                  </div>
                </Section>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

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
import { Panel, Rows, Section } from "@/components/ui/panel";
import { Statement } from "@/components/statement";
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
import { usePhone } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/shell/page-header";
import type { Category } from "@/types";

const REVIEW_ROWS = 4;
const REVIEW_ROWS_PHONE = 2;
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
    "freeCents" | "budgetCents" | "spentCents" | "toComeCents" | "daysLeft"
  > | null;
  /** Spent by today, excluding bills only with a budget, and the pace to hold it against. */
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
  pending?: {
    count: number;
    chargesCents: number;
    creditsCents: number;
    foreignCount: number;
  };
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
  const direction = gap > 0 ? (data.free ? "ahead of" : "above") : "under";
  const amount = formatMoney(Math.abs(gap));
  return isTouch(gap, data.allowanceCents)
    ? `A touch ${direction} ${pace}, by ${amount}`
    : `${amount} ${direction} ${pace}`;
}

const seeAll = (to: LinkProps, what: string) => (
  <Link
    {...to}
    aria-label={
      what === "to review" ? "Review all transactions" : `See all ${what}`
    }
    className={cn(
      buttonClass({ variant: "quiet", size: "sm" }),
      "-mr-3 text-accent-ink",
    )}
  >
    {what === "to review" ? "Review all →" : "See all"}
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
    <Rows>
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
              className="relative flex items-center gap-3 border-b border-line py-2.5"
            >
              <span
                aria-hidden="true"
                className="flex size-9 shrink-0 items-center justify-center rounded-control bg-warn-wash text-warn"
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
    </Rows>
  );
}

/**
 * What the big number leaves out or takes in, said only when it matters. What
 * could change the number comes first, with the way to settle it.
 */
function Notes({ data }: { data: OverviewData }) {
  const link =
    "font-medium text-ink underline decoration-line-strong underline-offset-4 hover:decoration-current";
  const { unansweredOutCents: out, unansweredInCents: back } = data;
  const small: [string, ReactNode][] = [];
  if (data.free && data.unbudgetedCents > 0)
    small.push([
      "unbudgeted",
      <>
        <Link to="/budgets" className={link}>
          {formatMoney(data.unbudgetedCents)}
        </Link>{" "}
        went to things with no budget.
      </>,
    ]);
  if (data.otherCurrencies)
    small.push([
      "currencies",
      <>
        Other currencies excluded ·{" "}
        <Link
          to="/accounts"
          className="font-semibold text-accent-ink hover:underline"
        >
          View accounts
        </Link>
      </>,
    ]);
  const p = data.pending;
  if (!p?.count && !out && !back && !small.length) return null;
  return (
    <div data-slot="notes" className="flex flex-col gap-2 text-small">
      {p && p.count > 0 && (
        <Link
          to="/transactions"
          search={{ pending: "1" }}
          className="flex items-center justify-between gap-3 rounded-control bg-rail px-3 py-3 text-ink-2"
        >
          <span>
            <strong className="block text-ink">Pending · {p.count}</strong>
            {[
              p.chargesCents && formatMoney(p.chargesCents) + " in charges",
              p.creditsCents && formatMoney(p.creditsCents) + " in credits",
              p.foreignCount && p.foreignCount + " in other currencies",
            ]
              .filter(Boolean)
              .join(" · ")}
            <span className="block text-ink-3">
              Excluded from spending and budgets until posted.
            </span>
          </span>
          <span className="shrink-0 font-semibold text-accent-ink">View →</span>
        </Link>
      )}
      {(out > 0 || back > 0) && (
        <p className="flex flex-wrap items-center justify-between gap-x-3 rounded-control bg-warn-wash px-3 py-2 text-ink-2">
          <span>
            <strong className="block text-warn">
              Possible transfers · All months
            </strong>
            {[
              out && `${formatMoney(out)} out`,
              back && `${formatMoney(back)} in`,
            ]
              .filter(Boolean)
              .join(" and ")}{" "}
            excluded
          </span>
          <Link
            to="/transactions"
            search={{ unanswered: "1" }}
            className="inline-flex min-h-11 items-center gap-1 font-semibold text-accent-ink hover:underline"
          >
            Review<span className="sr-only"> possible transfers</span>
            <span aria-hidden="true">→</span>
          </Link>
        </p>
      )}
      {small.length > 0 && (
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-ink-2">
          {small.map(([key, note]) => (
            <li key={key}>{note}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Calm({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-4 py-4">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-good-wash text-good">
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
      <div className="flex flex-wrap items-center justify-between gap-4 py-4">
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
    <div
      key={budget.category.id}
      className="open-row border-b border-line py-2.5"
    >
      <BudgetBar {...budget} />
      <Link
        to="/transactions"
        search={{ ...monthDates(data.month), categories: budget.category.id }}
        aria-label={`See ${budget.category.name} this month`}
        className="absolute inset-0 rounded-control"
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
  const phone = usePhone();
  const reviews = phone ? REVIEW_ROWS_PHONE : REVIEW_ROWS;

  const pace = (
    <div
      data-slot="pace"
      className="min-w-0 border-line-strong md:border-t md:pt-3 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-10"
    >
      <div className="flex min-h-5 flex-wrap items-baseline justify-between gap-x-4 text-small">
        <h2 className="text-body font-semibold text-ink">
          {data && !data.free ? "Spending pace" : "Pace without bills"}
        </h2>
        {data ? (
          remark && <p className="text-ink-2">{remark}</p>
        ) : (
          // In a line of the same type, so it wraps where the remark will.
          <p>
            <Skeleton className="inline-block h-3.5 w-48 align-middle" />
          </p>
        )}
      </div>
      {data ? (
        <PaceChart
          month={data.month}
          daysInMonth={data.daysInMonth}
          spentCents={data.spentByDay}
          allowanceCents={data.allowanceCents}
          paceCents={data.paceByDay ?? undefined}
          paceName={data.free ? "Even pace" : "Usual pace"}
          projectedCents={data.projection?.totalCents}
          height={phone ? 144 : 168}
          note={
            data.projection ? (
              <details>
                <summary className="min-h-11 cursor-pointer pt-1.5 text-ink-2 hover:underline md:min-h-8">
                  Dotted · {shortDate(monthDates(data.month).to)} estimate{" "}
                  <strong className="text-ink">
                    {formatMoney(data.projection.totalCents, "balance", "auto")}
                  </strong>
                </summary>
                <span data-projection="">
                  {projectionWords(data.projection, monthDates(data.month).to)}
                </span>
              </details>
            ) : undefined
          }
        />
      ) : (
        <>
          <Skeleton className="h-36 rounded-control md:h-42" />
          {/* Room for the projection, wrapping where it will. */}
          <p
            aria-hidden
            className="invisible flex min-h-11 items-start justify-between gap-x-4 pt-1.5 text-micro md:min-h-8"
          >
            <span className="min-w-0 flex-1">
              Dotted · Mar 31 estimate{" "}
              <strong>{formatMoney(88500, "balance", "auto")}</strong>
            </span>
            <span className="shrink-0 px-1 font-medium">Show as table</span>
          </p>
        </>
      )}
    </div>
  );
  return (
    <>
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
      {banner}
      {failed ? (
        <Panel>
          <ErrorState title="Couldn’t load your month" onRetry={retry}>
            Your data is fine. Try again in a moment.
          </ErrorState>
        </Panel>
      ) : (
        <div className="flex flex-col gap-4 md:gap-6">
          <Statement
            aria-label={
              data && !data.free
                ? "Spending against your average"
                : "Free to spend and pace"
            }
            data-slot="answer"
            className="grid gap-x-10 gap-y-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]"
          >
            <div data-slot="free" className="flex min-w-0 flex-col">
              {!data ? (
                <FreeToSpendSkeleton className="flex-1" />
              ) : data.free ? (
                <FreeToSpend
                  month={data.month}
                  {...data.free}
                  ahead={ahead}
                  className="flex-1 lg:justify-center lg:[&_dl]:mt-6"
                  links={
                    spent && {
                      budgeted: { to: "/budgets" },
                      spent,
                      toCome: { to: "/recurring" },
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
            </div>
            {!phone && pace}
          </Statement>

          {phone && pace}
          {data && linked && <Notes data={data} />}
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
          <div className="flex flex-col gap-8 lg:grid lg:grid-cols-[minmax(0,17fr)_minmax(19rem,11fr)] lg:items-start lg:gap-x-10">
            <div className="contents lg:flex lg:min-w-0 lg:flex-col lg:gap-8">
              <Section
                title={
                  data?.reviewCount
                    ? `To review · ${data.reviewCount.toLocaleString("en-US")}`
                    : "To review"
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
                      items={data.review.slice(0, reviews)}
                      today={data.today}
                      onAnswer={onAnswer}
                      onOpen={onOpen}
                    />
                  ) : (
                    <ReviewListSkeleton rows={reviews} />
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
            <div className="contents lg:flex lg:min-w-0 lg:flex-col lg:gap-8">
              <Section
                title="Budgets under pressure"
                action={linked && seeAll({ to: "/budgets" }, "budgets")}
              >
                <Rows data-slot="budgets">
                  {!data ? (
                    [0, 1, 2].map((i) => (
                      <div key={i} className="border-b border-line py-2.5">
                        <BudgetBarSkeleton />
                      </div>
                    ))
                  ) : linked ? (
                    <Budgets data={data} />
                  ) : (
                    data.budgets.map((budget) => (
                      <div
                        key={budget.category.id}
                        className="border-b border-line py-2.5"
                      >
                        <BudgetBar {...budget} />
                      </div>
                    ))
                  )}
                </Rows>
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

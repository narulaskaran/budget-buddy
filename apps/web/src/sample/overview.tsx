// The finished sample: Overview composed from typed sample data, to prove the
// system works. Reached from the gallery only, and says it is not real.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { PaceChart } from "@/charts/pace-chart";
import { BudgetBar, BudgetBarSkeleton } from "@/components/budget-bar";
import { FreeToSpend, FreeToSpendSkeleton } from "@/components/free-to-spend";
import { MoneyAmount } from "@/components/money-amount";
import { MonthFlow, MonthFlowSkeleton } from "@/components/month-flow";
import {
  ReviewList,
  ReviewListSkeleton,
  type Answer,
  type ReviewItem,
} from "@/components/review-list";
import { Panel, Section } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { UpcomingList, UpcomingListSkeleton } from "@/components/upcoming-list";
import { longDate, shortDate } from "@/lib/date";
import { formatMoney } from "@/lib/money";
import { PageHeader } from "@/shell/page-header";
import {
  budgets,
  categories,
  DAYS_IN_MONTH,
  MONTH,
  monthFigures,
  TODAY,
  transactions,
  upcoming,
  type CategoryId,
} from "./data.ts";

const suggestions: Record<string, CategoryId> = {
  coffee: "dining",
  books: "fun",
  fuel: "transport",
};
const queue: ReviewItem[] = ["roommate", "books", "coffee", "fuel"].map(
  (id) => ({
    txn: transactions.find((t) => t.id === id)!,
    suggested: suggestions[id] && categories[suggestions[id]],
  }),
);

const pressured: CategoryId[] = ["fun", "transport", "groceries"];

/** One honest remark. "A touch" only when the gap is small. */
function paceRemark(figures: ReturnType<typeof monthFigures>): string {
  const gap = figures.spentCents - figures.paceCents;
  if (gap === 0) return "Right on pace";
  const small = Math.abs(gap) * 20 <= figures.allowanceCents;
  return `${small ? "A touch " : ""}${gap > 0 ? "ahead of" : "under"} pace, by ${formatMoney(Math.abs(gap))}`.replace(
    /^./,
    (first) => first.toUpperCase(),
  );
}

/** Stands in for the API, with a delay so loading can be seen and measured. */
const load = (delay: number) =>
  new Promise<ReviewItem[]>((resolve) => setTimeout(resolve, delay, queue));

export default function SampleOverview() {
  const delay = Number(new URLSearchParams(location.search).get("delay") ?? 0);
  const query = useQuery({
    queryKey: ["sample-overview", delay],
    queryFn: () => load(delay),
    staleTime: Infinity,
  });
  const [answers, setAnswers] = useState<Record<string, Answer>>({});

  const items = query.data?.filter((item) => !answers[item.txn.id]);
  const asSpending = answers.roommate === "spending";
  const figures = monthFigures(asSpending);
  const day = figures.day;

  const answer = (item: ReviewItem, choice: Answer) => {
    const { id } = item.txn;
    setAnswers((all) => ({ ...all, [id]: choice }));
    notify(
      choice === "confirm"
        ? `Filed under ${item.suggested!.name}`
        : choice === "spending"
          ? "Counted as spending"
          : "Marked as a transfer",
      () =>
        setAnswers((all) =>
          Object.fromEntries(Object.entries(all).filter(([key]) => key !== id)),
        ),
      `${item.txn.merchant}, ${formatMoney(Math.abs(item.txn.amountCents))}`,
    );
  };

  const pace = {
    month: MONTH,
    daysInMonth: DAYS_IN_MONTH,
    spentCents: figures.spentByDay,
    allowanceCents: figures.allowanceCents,
  };

  return (
    <>
      <p className="mb-5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-control border border-dashed border-accent-ink bg-accent-wash px-4 py-2 text-small">
        <span>
          <strong className="font-semibold text-accent-ink">
            Sample data.
          </strong>{" "}
          An invented household on {shortDate(TODAY)}. None of this is yours.
        </span>
        <Link
          to="/gallery"
          className="rounded-tag py-1 font-semibold text-accent-ink underline underline-offset-4"
        >
          Back to the gallery
        </Link>
      </p>
      <PageHeader title="Overview" aside={longDate(TODAY)} />
      {query.isError ? (
        <Panel>
          <ErrorState
            title="Couldn’t load your month"
            onRetry={() => void query.refetch()}
          >
            Your data is fine. Try again in a moment.
          </ErrorState>
        </Panel>
      ) : (
        <div className="flex flex-col gap-10 lg:gap-12">
          <section
            aria-label="Free to spend and pace"
            data-slot="answer"
            className="grid items-start gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]"
          >
            <div data-slot="free">
              {items ? (
                <FreeToSpend
                  month={MONTH}
                  freeCents={figures.freeCents}
                  budgetCents={figures.budgetCents}
                  billsCents={figures.paidCents + figures.expectedCents}
                  spentCents={figures.spentCents}
                  daysLeft={figures.daysLeft}
                />
              ) : (
                <FreeToSpendSkeleton />
              )}
            </div>
            <div className="min-w-0" data-slot="pace">
              <div className="flex min-h-6 flex-wrap items-baseline justify-between gap-x-4">
                <h2 className="text-body font-medium text-ink-2">
                  Spending pace, bills aside
                </h2>
                {items ? (
                  <p className="font-serif text-aside text-ink-2 italic">
                    {paceRemark(figures)}
                  </p>
                ) : (
                  // In a line of the same type, so it wraps where the remark will.
                  <p className="font-serif text-aside">
                    <Skeleton className="inline-block h-4 w-64 align-middle" />
                  </p>
                )}
              </div>
              {items ? (
                <PaceChart {...pace} height={224} />
              ) : (
                <div className="pb-11 md:pb-8">
                  <Skeleton className="h-56 rounded-control" />
                </div>
              )}
            </div>
          </section>

          {/* On a phone the columns dissolve and `order` sets the reading order. */}
          <div className="flex flex-col gap-10 lg:grid lg:grid-cols-[minmax(0,7fr)_minmax(20rem,5fr)] lg:items-start lg:gap-x-8">
            <div className="contents lg:flex lg:min-w-0 lg:flex-col lg:gap-10">
              <Section
                title="To review"
                aside={
                  items && items.length > 0
                    ? `${items.length} to look at`
                    : undefined
                }
              >
                <div data-slot="review">
                  {items ? (
                    <ReviewList items={items} today={TODAY} onAnswer={answer} />
                  ) : (
                    <ReviewListSkeleton />
                  )}
                </div>
              </Section>
              <Section title="This month so far" className="max-lg:order-last">
                <div data-slot="flow">
                  {items ? (
                    <MonthFlow
                      inCents={figures.incomeCents}
                      outCents={figures.outCents}
                    />
                  ) : (
                    <MonthFlowSkeleton />
                  )}
                </div>
              </Section>
            </div>
            <div className="contents lg:flex lg:min-w-0 lg:flex-col lg:gap-10">
              <Section title="Budgets under pressure" aside="The mark is today">
                <Panel
                  data-slot="budgets"
                  className="flex flex-col gap-5 p-4 md:p-5"
                >
                  {pressured.map((id) =>
                    items ? (
                      <BudgetBar
                        key={id}
                        category={categories[id]}
                        budgetCents={budgets[id]}
                        spentCents={figures.spentIn(id)}
                        day={day}
                        daysInMonth={DAYS_IN_MONTH}
                      />
                    ) : (
                      <BudgetBarSkeleton key={id} />
                    ),
                  )}
                </Panel>
              </Section>
              <Section
                title="Coming up"
                aside={
                  items ? (
                    <>
                      <MoneyAmount
                        cents={figures.expectedCents}
                        display="auto"
                      />{" "}
                      still to pay
                    </>
                  ) : undefined
                }
              >
                <div data-slot="upcoming">
                  {items ? (
                    <UpcomingList bills={upcoming} today={TODAY} />
                  ) : (
                    <UpcomingListSkeleton />
                  )}
                </div>
              </Section>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

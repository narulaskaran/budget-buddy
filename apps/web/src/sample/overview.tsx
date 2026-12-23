// The finished sample: Overview composed from typed sample data, to prove the
// system works. Reached from the gallery only, and says it is not real.
import { transferWords } from "@/lib/question";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import type { Answer, ReviewItem } from "@/components/review-list";
import { notify } from "@/components/ui/toast";
import { shortDate } from "@/lib/date";
import { formatMoney } from "@/lib/money";
import { OverviewView, type OverviewData } from "@/screens/overview/view";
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

  const answer = (item: ReviewItem, choice: Answer) => {
    const { id } = item.txn;
    setAnswers((all) => ({ ...all, [id]: choice }));
    notify(
      choice === "confirm"
        ? `Filed under ${item.suggested!.name}`
        : choice === "spending"
          ? transferWords(item.txn.amountCents).done
          : "Marked as a transfer",
      () =>
        setAnswers((all) =>
          Object.fromEntries(Object.entries(all).filter(([key]) => key !== id)),
        ),
      `${item.txn.merchant}, ${formatMoney(Math.abs(item.txn.amountCents))}`,
    );
  };

  const data: OverviewData | undefined = items && {
    today: TODAY,
    month: MONTH,
    day: figures.day,
    daysInMonth: DAYS_IN_MONTH,
    free: {
      freeCents: figures.freeCents,
      budgetCents: figures.budgetCents,
      billsCents: figures.paidCents + figures.expectedCents,
      spentCents: figures.spentCents,
      daysLeft: figures.daysLeft,
    },
    spentToDateCents: figures.spentCents,
    paceCents: figures.paceCents,
    spentByDay: figures.spentByDay,
    paceByDay: null,
    allowanceCents: figures.allowanceCents,
    projection: {
      totalCents: figures.spentCents + 58_000,
      months: ["2025-12", "2026-01", "2026-02"],
    },
    averageCents: null,
    averageMonths: [],
    unbudgetedCents: 0,
    unansweredOutCents: 0,
    unansweredInCents: 0,
    otherCurrencies: false,
    review: items,
    reviewCount: items.length,
    incomeCents: figures.incomeCents,
    outCents: figures.outCents,
    budgets: pressured.map((id) => ({
      category: categories[id],
      budgetCents: budgets[id],
      spentCents: figures.spentIn(id),
      expectedCents: figures.expectedIn(id),
      day: figures.day,
      daysInMonth: DAYS_IN_MONTH,
    })),
    bills: upcoming,
    expectedCents: figures.expectedCents,
    unusual: [],
    banks: [],
    backups: null,
    missed: [],
  };

  return (
    <OverviewView
      data={data}
      today={TODAY}
      failed={query.isError}
      retry={() => void query.refetch()}
      onAnswer={answer}
      banner={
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
      }
    />
  );
}

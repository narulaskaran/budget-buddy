// Overview on the server: one request draws the whole page.
import { guessOf, transferWords } from "@/lib/question";
import type { paths } from "@budget-buddy/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { Answer, ReviewItem } from "@/components/review-list";
import { api, keys, unwrap } from "@/lib/api";
import { useChanges } from "@/lib/changes";
import { chartColor } from "@/lib/colour";
import { formatMoney } from "@/lib/money";
import { OverviewFirstRun } from "@/screens/first-run";
import type { Category } from "@/types";
import { OverviewView, type OverviewData } from "./view.tsx";

type Page =
  paths["/api/v1/overview"]["get"]["responses"][200]["content"]["application/json"];

/** Under `months`, so a change or Undo anywhere reads it again. */
const key = [...keys.months, "overview"];

export function toView(page: Page): OverviewData {
  const { summary: month } = page;
  const categories = new Map<string, Category>(
    page.categories.map((c) => [
      c.id,
      { id: c.id, name: c.name, emoji: c.emoji, color: chartColor(c.colour) },
    ]),
  );
  const category = (id: string | null) => categories.get(id ?? "") ?? null;
  const pace = page.pace.map((day) => day.ceilingCents);
  const budgetOf = new Map(month.categories.map((c) => [c.categoryId, c]));
  return {
    today: page.today,
    month: month.month,
    day: month.day,
    daysInMonth: month.daysInMonth,
    free:
      month.freeToSpendCents === null
        ? null
        : {
            freeCents: month.freeToSpendCents,
            budgetCents: month.budgetCents ?? 0,
            billsCents: month.recurringPaidCents + month.recurringExpectedCents,
            spentCents: month.nonRecurringSpendCents,
            daysLeft: month.daysInMonth - month.day + 1,
          },
    spentToDateCents: month.spentToDateCents,
    paceCents: month.paceCeilingCents ?? month.averagePaceCents,
    spentByDay: page.pace.flatMap((day) => day.spentCents ?? []),
    paceByDay: pace.includes(null) ? null : (pace as number[]),
    allowanceCents: pace.at(-1) ?? null,
    projection: page.projection,
    averageCents: month.averageCents,
    averageMonths: month.averageMonths,
    unbudgetedCents: month.unbudgetedSpendCents,
    unansweredOutCents: month.unansweredOutCents,
    unansweredInCents: month.unansweredInCents,
    otherCurrencies: month.foreignAccountIds.length > 0,
    review: page.review.map((row) => ({
      txn: {
        id: row.id,
        date: row.date,
        merchant: row.merchant || row.description,
        amountCents: row.amountCents,
        account: row.accountId,
        category: category(row.categoryId),
        pending: row.pending,
        transfer: row.question !== null,
      },
      suggested: category(row.suggestedCategoryId) ?? undefined,
      agent: row.suggestion?.agent,
      guess: row.question ? guessOf(row.guess, true, category) : undefined,
      why:
        row.question || row.suggestedCategoryId ? undefined : row.why.join(" "),
    })),
    reviewCount: page.reviewCount,
    incomeCents: page.net.incomeCents,
    outCents: page.net.spendingCents,
    budgets: page.budgets.map((b) => ({
      category: category(b.categoryId) ?? {
        id: b.categoryId,
        name: b.name,
        emoji: "🏷️",
        color: "other",
      },
      budgetCents: budgetOf.get(b.categoryId)?.budgetCents ?? b.effectiveCents,
      rolloverCents: budgetOf.get(b.categoryId)?.rolloverInCents,
      spentCents: b.netSpendCents,
      billsPaidCents: budgetOf.get(b.categoryId)?.recurringSpentCents,
      expectedCents: b.expectedCents,
      leftCents: b.remainingCents,
      day: month.day,
      daysInMonth: month.daysInMonth,
    })),
    bills: page.bills.map((bill) => ({
      id: bill.id,
      name: bill.name,
      date: bill.dueDate,
      cents: -bill.amountCents,
      category: category(bill.categoryId),
      recurringId: bill.recurringId,
      scheduled: bill.scheduled,
    })),
    expectedCents: month.recurringExpectedCents,
    unusual: page.unusual,
    banks: page.connections,
    backups: page.backups,
    missed: page.missedCharges.map((c) => ({
      id: c.id,
      merchant: c.merchant,
      cents: -c.amountCents,
      dueDate: c.dueDate,
      daysLate: c.daysLate,
    })),
  };
}

export default function OverviewScreen() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const changes = useChanges();
  const { data, isError, refetch } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => unwrap(api.GET("/api/v1/overview", { signal })),
    select: (page) => ({
      hasAccounts: page.hasAccounts,
      view: toView(page),
    }),
  });

  const answer = ({ txn, suggested, guess }: ReviewItem, choice: Answer) => {
    const params = { path: { id: txn.id } };
    void changes.run({
      title:
        choice === "confirm"
          ? `Filed under ${suggested!.name}`
          : choice === "spending"
            ? transferWords(txn.amountCents).done
            : "Kept as your own transfer",
      detail: `${txn.merchant}, ${formatMoney(Math.abs(txn.amountCents))}`,
      apply() {
        const before = client.getQueryData<Page>(key);
        const at = before?.review.findIndex((row) => row.id === txn.id) ?? -1;
        if (at < 0) return () => {};
        const row = before!.review[at]!;
        const put = (next: (page: Page) => Page) =>
          client.setQueryData<Page>(key, (page) => page && next(page));
        put((page) => ({
          ...page,
          reviewCount: page.reviewCount - 1,
          review: page.review.filter((other) => other.id !== txn.id),
        }));
        return () =>
          put((page) =>
            page.review.some((other) => other.id === txn.id)
              ? page
              : {
                  ...page,
                  reviewCount: page.reviewCount + 1,
                  review: page.review.toSpliced(at, 0, row),
                },
          );
      },
      send: () =>
        choice === "confirm"
          ? unwrap(
              api.PATCH("/api/v1/transactions/{id}", {
                params,
                body: { categoryId: suggested!.id, reviewed: true },
              }),
            )
          : unwrap(
              api.POST("/api/v1/review/{id}/answer", {
                params,
                body: {
                  choice,
                  ...(choice === "spending" && {
                    categoryId: guess?.category?.id,
                  }),
                },
              }),
            ),
    });
  };

  if (data && !data.hasAccounts) return <OverviewFirstRun />;
  return (
    <OverviewView
      linked
      data={data?.view}
      failed={isError && !data}
      retry={() => void refetch()}
      onAnswer={answer}
      onOpen={(item) =>
        void navigate({
          to: "/transactions/$id",
          params: { id: item.txn.id },
        })
      }
    />
  );
}

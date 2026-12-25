// Overview on the server: one request draws the whole page.
import { bankWords, guessOf, transferWords } from "@/lib/question";
import type { paths } from "@budget-buddy/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { Answer, ReviewItem } from "@/components/review-list";
import { api, keys, unwrap } from "@/lib/api";
import { useChanges } from "@/lib/changes";
import { chartColor } from "@/lib/colour";
import { formatMoney } from "@/lib/money";
import { readType, typeNames } from "@/lib/txn-type";
import { OverviewFirstRun } from "@/screens/first-run";
import type { Category } from "@/types";
import { OverviewView, type OverviewData } from "./view.tsx";

type Page =
  paths["/api/v1/overview"]["get"]["responses"][200]["content"]["application/json"];

/** Under `months`, so a change or Undo anywhere reads it again. */
const key = [...keys.months, "overview"];

/** What one tap would settle about a row, or what has to be asked. */
function offered(
  row: Page["review"][number],
  category: (id: string | null) => Category | null,
): Omit<ReviewItem, "txn"> {
  const now = readType(row.type);
  const suggested = category(row.suggestedCategoryId);
  if (row.question) return { guess: guessOf(row.guess, false, category) };
  // It looks like something else altogether: the pair is offered as one.
  if (!row.suggestion && row.guess && row.guess.type !== now) {
    const guess = guessOf(row.guess, false, category)!;
    return { suggested: guess.category, retype: guess.type };
  }
  return suggested
    ? {
        suggested,
        retype: suggested.type === now ? undefined : suggested.type,
        agent: row.suggestion?.agent,
      }
    : { why: row.why.join(" ") };
}

export function toView(page: Page): OverviewData {
  const { summary: month } = page;
  const categories = new Map<string, Category>(
    page.categories.map((c) => [
      c.id,
      {
        id: c.id,
        name: c.name,
        emoji: c.emoji,
        color: chartColor(c.colour),
        type: c.type,
      },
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
        transfer: row.question !== null || row.type === "transfer",
        income: row.type === "income",
        bankWords: bankWords(row.merchant, row.description, row.parties),
      },
      ...offered(row, category),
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
        type: "regular",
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

  const answer = (item: ReviewItem, choice: Answer) => {
    const { txn, suggested, retype, guess } = item;
    const params = { path: { id: txn.id } };
    // Income is not one of the two answers, so it is set outright.
    const income = choice === "spending" && guess?.type === "income";
    const category = choice === "confirm" ? suggested : guess?.category;
    const type =
      choice === "confirm" ? retype : income ? guess.type : undefined;
    void changes.run({
      title:
        choice === "confirm" || income
          ? type
            ? `Counted as ${typeNames[type]}${category ? `, under ${category.name}` : ""}`
            : `Filed under ${category!.name}`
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
        choice === "confirm" || income
          ? unwrap(
              api.PATCH("/api/v1/transactions/{id}", {
                params,
                body: {
                  ...(type && { type }),
                  ...(category && { categoryId: category.id }),
                  reviewed: true,
                },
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

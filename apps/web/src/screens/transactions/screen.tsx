// The designed view, connected: the address says what to show, the server says
// what there is.
import {
  Outlet,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readFilters, writeFilters, addFilter } from "@/lib/address";
import type { Address } from "@/lib/address";
import { csvAddress, rememberFilters } from "@/lib/exports";
import { useChanges } from "@/lib/changes";
import { useAccounts, useCategories, useStatus, useTags } from "@/lib/queries";
import { readType } from "@/lib/txn-type";
import { useSettled } from "@/lib/use-settled";
import type { Txn } from "@/types";
import { useLedger, useReview, useTotals, waiting, type Item } from "./data.ts";
import { useEdits } from "./edits.ts";
import { Neighbors } from "./neighbors.ts";
import { FilterEditor, filterFields, type Editing } from "./filters.tsx";
import { bankWords, guessOf } from "@/lib/question";
import { suggestionOf } from "./suggestion.tsx";
import { Transactions, type Query } from "./view.tsx";

export default function TransactionsScreen() {
  const navigate = useNavigate();
  const address = useSearch({ strict: false }) as Address;
  const review = address.review === "1";
  const filters = useMemo(() => readFilters(address), [address]);

  // What is typed shows at once; the address follows it.
  const [search, setSearch] = useState(address.search ?? "");
  useEffect(() => {
    if (document.activeElement?.getAttribute("type") !== "search")
      setSearch(address.search ?? "");
  }, [address.search]);

  // The server is asked once the typing pauses; a newer question drops the old.
  const asked = useSettled(search, search ? 200 : 0);
  const query: Address = {
    ...writeFilters(filters),
    ...(asked && { search: asked }),
    ...(review && { needsReview: "1" }),
  };
  const exportHref = csvAddress(query);
  // Settings offers the same rows. Kept once the address has settled.
  useEffect(() => rememberFilters(query), [exportHref]);
  const status = useStatus();
  const categories = useCategories();
  const accounts = useAccounts();
  const tags = useTags();
  const list = useLedger(query);
  const totals = useTotals(query);
  const queue = useTotals({ needsReview: "1" });
  const waits = useReview(review);
  const changes = useChanges();

  const items = useMemo(
    () => list.data?.pages.flatMap((page) => page.items) ?? [],
    [list.data],
  );
  // An answered row leaves the queue before the server is asked again.
  const visible = useMemo(
    () => (review ? items.filter(waiting) : items),
    [items, review],
  );
  const rows = useMemo(() => {
    const account = new Map(accounts.data?.map((a) => [a.id, a.name]));
    const txn = (row: Item): Txn => {
      const category = categories.data?.byId.get(row.categoryId ?? "") ?? null;
      const wait = waits.data?.get(row.id);
      const question =
        waiting(row) &&
        (row.typeReason === "unpaired-transfer" || wait?.question != null);
      return {
        id: row.id,
        date: row.date,
        merchant: row.merchant,
        amountCents: row.amountCents,
        account: account.get(row.accountId) ?? "Account",
        category,
        pending: row.pending,
        excluded: row.excluded || category?.excluded,
        transfer: row.type === "transfer",
        income: row.type === "income",
        refund: row.typeReason === "refund",
        recurring: row.recurring,
        needsReview: waiting(row),
        question,
        spreadMonths: row.spreadMonths > 1 ? row.spreadMonths : undefined,
        splits: row.splits.length
          ? row.splits.map((part) => ({
              amountCents: part.amountCents,
              category:
                categories.data?.byId.get(part.categoryId ?? "") ?? null,
            }))
          : undefined,
        tags: row.tags.map((t) => t.name),
        note: row.notes ?? undefined,
        about: row.bankNote ?? undefined,
        bankWords:
          wait && bankWords(row.merchant, wait.description, wait.parties),
        likely: wait?.likelyCategories.map((c) => c.id),
        suggestion: suggestionOf(wait?.suggestion, categories.data?.byId),
        guess: guessOf(
          wait?.guess,
          !question && wait?.guess?.type === readType(row.type),
          (id) => categories.data?.byId.get(id),
        ),
        currency: row.currency === "USD" ? undefined : row.currency,
      };
    };
    return visible.map(txn);
  }, [visible, accounts.data, categories.data, waits.data]);

  const staleCount =
    totals.isPlaceholderData || asked !== search || totals.data === undefined;
  const onEdit = useEdits({
    rows: visible,
    matches: staleCount ? undefined : totals.data,
    tags: tags.data ?? [],
    category: (id) => categories.data?.byId.get(id),
  });

  const { hasNextPage, isFetching, isError, fetchNextPage } = list;
  const onEnd = useCallback(() => {
    if (hasNextPage && !isFetching && !isError && !changes.pending)
      void fetchNextPage();
  }, [hasNextPage, isFetching, isError, changes.pending, fetchNextPage]);
  // A queue worked down past what was loaded reads on.
  useEffect(() => {
    if (review && rows.length < 30) onEnd();
  }, [review, rows.length, onEnd]);

  const neighbors = useMemo(
    () => ({ ids: rows.map((row) => row.id), more: onEnd }),
    [rows, onEnd],
  );

  // Closing the detail puts the keys back on the review bar or its row.
  const { id } = useParams({ strict: false });
  const opened = useRef<string>(undefined);
  useEffect(() => {
    const was = opened.current;
    opened.current = id;
    if (!was || id) return;
    const frame = requestAnimationFrame(() =>
      (
        (review
          ? document.querySelector<HTMLElement>("[data-review-bar]")
          : null) ??
        document.querySelector<HTMLElement>(`[data-txn="${was}"] button`)
      )?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(frame);
  }, [id, review]);

  const [editing, setEditing] = useState<Editing>();
  function onQuery(next: Query) {
    setSearch(next.search);
    void navigate({
      to: "/transactions",
      search: {
        ...writeFilters(next.filters),
        ...(next.search && { search: next.search }),
        ...(next.review && { review: "1" }),
      },
      // Typing is one step back, not one for every letter.
      replace: next.review === review,
      resetScroll: false,
    });
  }

  const needed = [status, categories, accounts];
  const failed = needed.some((q) => q.isError) || (isError && !list.data);
  const loading = needed.some((q) => q.isPending) || list.isPending;
  const nothing = !review && !search && !filters.length && items.length === 0;
  return (
    <>
      <Transactions
        status={
          failed ? "failed" : loading ? "loading" : nothing ? "empty" : "ready"
        }
        retry={() => {
          for (const q of [...needed, list, totals, queue]) void q.refetch();
        }}
        txns={rows}
        today={status.data?.today ?? "2000-01-01"}
        query={{ search, filters, review }}
        fields={filterFields({
          categories: categories.data?.categories ?? [],
          groups: categories.data?.groups ?? [],
          accounts: accounts.data ?? [],
          tags: tags.data ?? [],
          today: status.data?.today ?? "",
          edit: setEditing,
        })}
        categories={categories.data?.categories ?? []}
        tags={tags.data?.map((t) => t.name)}
        exportHref={exportHref}
        count={totals.data?.count}
        staleCount={staleCount}
        net={totals.data?.netCents}
        remaining={queue.data?.count}
        more={hasNextPage}
        moreError={list.isFetchNextPageError || (isError && !!list.data)}
        onRetryMore={() => void fetchNextPage()}
        virtual={{
          more: hasNextPage,
          restoreKey: JSON.stringify(query),
          onEnd,
        }}
        onQuery={onQuery}
        onOpen={(t) =>
          void navigate({
            to: "/transactions/$id",
            params: { id: t.id },
            search: address,
            resetScroll: false,
          })
        }
        onUndo={changes.undo}
        openId={id}
        onEdit={onEdit}
        onConnect={() => void navigate({ to: "/connections" })}
      />
      {editing && (
        <FilterEditor
          editing={editing}
          onClose={() => setEditing(undefined)}
          onApply={(filter, replacing) =>
            onQuery({
              search,
              review,
              filters: addFilter(filters, filter, replacing),
            })
          }
        />
      )}
      <Neighbors value={neighbors}>
        <Outlet />
      </Neighbors>
    </>
  );
}

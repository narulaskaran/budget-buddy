// The drawer, connected. It has an address of its own, steps through the rows
// behind it, and saves each change as it is made.
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { use, useEffect, useRef, useState } from "react";
import { ApiError } from "@budget-buddy/api-client";
import { notify } from "@/components/ui/toast";
import { api, keys, unwrap } from "@/lib/api";
import { useChanges } from "@/lib/changes";
import { fullDate, shortDate } from "@/lib/date";
import { fieldText } from "@/lib/money";
import { useAccounts, useCategories, useTags } from "@/lib/queries";
import { categoryKind, readType, typeNames } from "@/lib/txn-type";
import type { TxnType } from "@/types";
import { changeList } from "../transaction-drawer/changes.ts";
import {
  TransactionDrawer,
  type Action,
  type Detail,
} from "../transaction-drawer/view.tsx";
import { patchRows, type Detail as Row, type Item } from "./data.ts";
import { useEdits } from "./edits.ts";
import { suggestionOf } from "./suggestion.tsx";
import { Neighbors } from "./neighbors.ts";
import { SameForAll } from "./same-for-all.tsx";

const isGone = (error: unknown) =>
  error instanceof ApiError && error.status === 404;

const oneQuery = (id: string) => ({
  queryKey: keys.detail(id),
  // A row that isn't there won't turn up by asking again.
  retry: (failures: number, error: unknown) => !isGone(error) && failures < 2,
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    unwrap(
      api.GET("/api/v1/transactions/{id}", {
        signal,
        params: { path: { id } },
      }),
    ),
});

const categoryFrom: Record<string, string> = {
  user: "Set by you",
  rule: "Set by a rule",
  agent: "Set by your agent",
  provider: "From your bank",
};

export default function TransactionDetail() {
  const { id = "" } = useParams({ strict: false });
  const client = useQueryClient();
  const navigate = useNavigate();
  const changes = useChanges();
  const detail = useQuery(oneQuery(id));
  const categories = useCategories();
  const accounts = useAccounts();
  const tags = useTags();
  const data = detail.data;

  // Offered only for what was just set here, not each time an old one is opened.
  const [set, touched] = useState<ReadonlySet<string>>(new Set());

  const partners = useQueries({
    queries: [
      ...(data?.pair ? [data.pair.partnerId] : []),
      ...(data?.refundOf ? [data.refundOf] : []),
      ...(data?.refunds.map((r) => r.id) ?? []),
    ].map(oneQuery),
  });

  // Where this row sits behind the drawer. One that has just left the list, as
  // an answered one leaves the queue, keeps its old place.
  const { ids, more } = use(Neighbors);
  const found = ids.indexOf(id);
  const place = useRef({ id, at: found });
  if (found >= 0) place.current = { id, at: found };
  else if (place.current.id !== id) place.current = { id, at: -1 };
  const at = place.current.at;
  const previous = at > 0 ? ids[at - 1] : undefined;
  const next = at < 0 ? undefined : ids[found < 0 ? at : at + 1];
  useEffect(() => {
    // The rows either side are read ahead, so stepping is instant.
    for (const near of [previous, next])
      if (near) void client.prefetchQuery(oneQuery(near));
    if (at >= 0 && at >= ids.length - 3) more();
  }, [client, previous, next, at, ids.length, more]);

  const go = (to: string, replace: boolean) =>
    void navigate({
      to: "/transactions/$id",
      params: { id: to },
      search: true,
      replace,
      resetScroll: false,
    });

  const categoryOf = (of: string | null) => categories.data?.byId.get(of ?? "");
  const categoryName = (of: string) => categoryOf(of)?.name;
  // The category a new type let go of comes back with the old type, as long as
  // nothing else was set in between.
  const dropped = useRef<{ id: string; type: TxnType; categoryId: string }>(
    undefined,
  );
  const item: Item | undefined = data && {
    ...data,
    type: data.type as Item["type"],
    recurring: !!data.recurring,
  };
  const edit = useEdits({
    rows: item ? [item] : [],
    matches: undefined,
    tags: tags.data ?? [],
    category: categoryOf,
  });

  function save(
    title: string,
    patch: Partial<Item> & Record<string, unknown>,
    send: () => Promise<{ batch: string | null }>,
    note?: string,
  ) {
    void changes.run({
      title,
      detail: note,
      apply: () => patchRows(client, new Set([id]), () => patch),
      send,
    });
  }
  const path = { params: { path: { id } } };
  const send = (body: {
    merchant?: string | null;
    categoryId?: string | null;
    type?: TxnType | null;
    reviewed?: boolean;
    seenCategoryId?: string;
    spreadMonths?: 1 | 3 | 6 | 12;
  }) => {
    return () =>
      unwrap(api.PATCH("/api/v1/transactions/{id}", { ...path, body }));
  };

  function act(row: Row, action: Action) {
    if (
      ["merchant", "category", "type", "answer"].includes(action.do) &&
      // It has its rule already.
      !(action.do === "answer" && action.remember)
    )
      touched((ids) => new Set(ids).add(id));
    const before = dropped.current;
    dropped.current = undefined;
    switch (action.do) {
      case "merchant":
        if (action.value === null)
          return save(
            "Back to the bank’s name",
            { merchant: row.bankMerchant, merchantSource: "provider" },
            send({ merchant: null }),
          );
        return save(
          `Renamed to ${action.value}`,
          { merchant: action.value },
          send({ merchant: action.value }),
        );
      case "category":
        if (action.value === null)
          return save(
            "Back to the bank’s category",
            {},
            send({ categoryId: null }),
          );
        return edit([id], "Category", action.value);
      case "type": {
        const type = action.value;
        if (!type)
          return save("Type left to Budget Buddy", {}, send({ type: null }));
        const now = categoryOf(row.categoryId);
        const lost = !row.splits.length && now && now.type !== type;
        if (lost && now.type === readType(row.type))
          dropped.current = { id, type: now.type, categoryId: now.id };
        const back =
          before && before.id === id && before.type === type && !row.categoryId
            ? { categoryId: before.categoryId }
            : {};
        return save(
          `Counted as ${typeNames[type]}`,
          {
            type,
            typeReason: "user",
            // Saying what it is answers what To Review was asking.
            reviewed: true,
            needsReview: false,
            ...(lost && { categoryId: null, categorySource: "none" }),
            ...back,
          },
          send({
            type,
            reviewed: true,
            ...(now && !lost && { seenCategoryId: now.id }),
            ...back,
          }),
          lost ? `${categoryKind(now)}, so it was cleared.` : undefined,
        );
      }
      case "tag":
        return edit([id], "Tag", action.value);
      case "note":
        return edit([id], "Note", action.value);
      case "exclude":
        return edit([id], "Exclude");
      case "reviewed":
        if (action.value) return edit([id], "Mark reviewed");
        return save(
          "Marked not reviewed",
          { reviewed: false },
          send({ reviewed: false }),
        );
      case "answer":
        return edit(
          [id],
          action.spending ? "Spending" : "Own account",
          undefined,
          undefined,
          action.remember,
        );
      case "spread":
        return save(
          action.months > 1
            ? `Spread over ${action.months} months`
            : "Stopped spreading",
          { spreadMonths: action.months },
          send({ spreadMonths: action.months as 1 | 3 | 6 | 12 }),
        );
      case "split": {
        const parts = action.parts.map((part) => ({
          categoryId: part.category || null,
          amountCents: part.cents,
        }));
        return save(
          parts.length ? "Split saved" : "Split removed",
          { splits: parts },
          () =>
            unwrap(
              parts.length
                ? api.PUT("/api/v1/transactions/{id}/splits", {
                    ...path,
                    body: { parts },
                  })
                : api.DELETE("/api/v1/transactions/{id}/splits", path),
            ),
        );
      }
      case "venmo":
        return save(
          action.paymentId ? "Venmo payment chosen" : "Not that payment",
          {},
          async () => {
            await unwrap(
              api.PUT("/api/v1/transactions/{id}/venmo", {
                ...path,
                body: { paymentId: action.paymentId },
              }),
            );
            return { batch: null };
          },
        );
      case "undo":
        return void changes.run({
          title: "Change undone",
          apply: () => () => {},
          send: async () => {
            const { batch, skipped } = await unwrap(
              api.POST("/api/v1/undo", { body: { batchId: action.id } }),
            );
            if (skipped.length)
              notify(
                "Not all of it could be undone",
                undefined,
                "Something has changed it again since.",
              );
            return { batch };
          },
        });
    }
  }

  function view(row: Row): Detail {
    const account = new Map(accounts.data?.map((a) => [a.id, a.name]));
    const category = categories.data?.byId.get(row.categoryId ?? "") ?? null;
    const tagNames = new Map(tags.data?.map((t) => [t.id, t.name]));
    const refunded = row.typeReason === "refund";
    const sign = Math.sign(row.amountCents);
    const splits = row.splits.length ? row.splits : null;
    const link = (to: string | undefined, label: string, neutral = false) => {
      const other = partners.find((q) => q.data?.id === to)?.data;
      return to && other
        ? [
            {
              id: to,
              label,
              detail: `${other.merchant} · ${account.get(other.accountId) ?? "Account"} · ${shortDate(other.date)}`,
              cents: other.amountCents,
              neutral,
            },
          ]
        : [];
    };
    return {
      txn: {
        id: row.id,
        date: row.date,
        merchant: row.merchant,
        amountCents: row.amountCents,
        account: account.get(row.accountId) ?? "Account",
        category,
        pending: row.pending,
        excluded: row.excluded,
        transfer: row.type === "transfer",
        income: row.type === "income",
        refund: refunded,
        needsReview: row.needsReview && !row.reviewed,
        question:
          row.needsReview &&
          !row.reviewed &&
          row.typeReason === "unpaired-transfer",
        spreadMonths: row.spreadMonths > 1 ? row.spreadMonths : undefined,
        splits: splits?.map((part) => ({
          amountCents: part.amountCents,
          category: categories.data?.byId.get(part.categoryId ?? "") ?? null,
        })),
        note: row.notes ?? undefined,
        about: row.bankNote ?? undefined,
        suggestion: suggestionOf(row.suggestion, categories.data?.byId),
        currency: row.currency === "USD" ? undefined : row.currency,
      },
      typeChosen: row.userType !== null,
      renamed: row.merchantSource === "user",
      categoryFrom: categoryFrom[row.categorySource] ?? "Not set yet",
      categoryChanged: ["user", "rule", "agent"].includes(row.categorySource),
      categoryId: row.categoryId ?? "",
      tags: row.tags.map((t) => t.name),
      reviewed: row.reviewed,
      venmo: row.venmo,
      bankText: row.description,
      boughtOn:
        row.authorizedDate && row.authorizedDate !== row.date
          ? row.authorizedDate
          : null,
      bank: row.bankDetails,
      links: [
        ...link(row.pair?.partnerId, "Other side of this transfer", true),
        ...link(row.refundOf ?? undefined, "Refund of"),
        ...row.refunds.flatMap((r) => link(r.id, "Refunded")),
      ],
      bill: row.recurring && {
        name: row.recurring.name,
        detail: `Recurring bill, due ${fullDate(row.recurring.dueDate)}`,
      },
      history: changeList(row.history, categoryName, (t) => tagNames.get(t)),
      parts: !splits
        ? []
        : splits.every((part) => Math.sign(part.amountCents) === sign)
          ? splits.map((part) => ({
              category: part.categoryId ?? "",
              text: fieldText(Math.abs(part.amountCents)),
              percent: false,
              flagged: part.flagged,
            }))
          : null,
      splitChanged: row.splits.some((part) => part.flagged),
    };
  }

  const needed = [detail, categories, accounts, tags];
  const gone = isGone(detail.error);
  const ready = data && categories.data && accounts.data && tags.data;
  return (
    <TransactionDrawer
      status={
        gone
          ? "empty"
          : needed.some((q) => q.isError && !q.data)
            ? "failed"
            : ready
              ? "ready"
              : "loading"
      }
      retry={() => {
        for (const q of needed) void q.refetch();
      }}
      detail={ready ? view(data) : null}
      categories={categories.data?.categories ?? []}
      knownTags={tags.data?.map((t) => t.name) ?? []}
      onClose={() =>
        void navigate({
          to: "/transactions",
          search: true,
          resetScroll: false,
        })
      }
      previous={previous ? () => go(previous, true) : undefined}
      next={next ? () => go(next, true) : undefined}
      offer={
        ready &&
        set.has(data.id) && (
          <SameForAll
            key={data.id}
            row={data}
            names={{
              category: categoryName,
              account: () => undefined,
              tag: () => undefined,
            }}
          />
        )
      }
      onLink={(to) => go(to, false)}
      onBills={() => void navigate({ to: "/recurring" })}
      onUndo={changes.undo}
      // Bound to this row, so that a draft saved on the way out lands on it.
      onAction={(action) => data && act(data, action)}
    />
  );
}

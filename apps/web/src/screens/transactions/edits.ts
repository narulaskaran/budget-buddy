// What each answer changes: on the screen at once, then on the server.
import { transferWords } from "@/lib/question";
import { useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { api, keys, unwrap } from "@/lib/api";
import { readType, typeNames } from "@/lib/txn-type";
import type { Category, TxnType } from "@/types";
import { useChanges } from "@/lib/changes";
import { patchRows, waiting, type Item, type Patch } from "./data.ts";
import type { Edit } from "./view.tsx";

/** Fields the server takes as they stand. */
type Fields = {
  categoryId?: string;
  type?: TxnType;
  excluded?: boolean;
  reviewed?: boolean;
  notes?: string | null;
};

const many = (count: number) => `${count.toLocaleString("en-US")} transactions`;
const answered: Patch = { reviewed: true, needsReview: false };

export function useEdits({
  rows,
  matches,
  tags,
  category,
}: {
  /** The loaded matches, in the order shown. */
  rows: Item[];
  /** The count and the filters shown, for "all matches". */
  matches: { count: number; filters: string } | undefined;
  tags: { id: string; name: string }[];
  category: (id: string) => Category | undefined;
}) {
  const client = useQueryClient();
  const changes = useChanges();
  /** Tags created before the catalog refetches, keyed by lowercase name. */
  const created = useRef(new Map<string, { id: string; name: string }>());

  function change(
    title: string,
    ids: string[],
    patch: (row: Item) => Patch,
    send: () => Promise<{ batch: string | null }>,
  ) {
    void changes.run({
      title,
      apply: () => patchRows(client, new Set(ids), patch),
      send,
    });
  }

  const save = (id: string, body: Fields & { tags?: string[] }) => () =>
    unwrap(
      api.PATCH("/api/v1/transactions/{id}", {
        params: { path: { id } },
        body,
      }),
    );

  function answer(row: Item, spending: boolean, categoryId?: string) {
    change(
      categoryId
        ? `Spending, under ${category(categoryId)?.name}`
        : spending
          ? transferWords(row.amountCents).done
          : "Kept as your own transfer",
      [row.id],
      (row) => ({
        ...answered,
        ...retyped(row, spending ? "regular" : "transfer"),
        ...(categoryId && { categoryId }),
      }),
      () =>
        unwrap(
          api.POST("/api/v1/review/{id}/answer", {
            params: { path: { id: row.id } },
            body: {
              choice: spending ? "spending" : "own-account",
              categoryId,
            },
          }),
        ),
    );
  }

  /** A new type lets go of a category that is not one of its own. */
  function retyped(row: Item, type: TxnType): Patch {
    const now = category(row.categoryId ?? "");
    return {
      type,
      typeReason: "user",
      ...(now && now.type !== type && { categoryId: null }),
    };
  }

  function tag(row: Item, name: string) {
    const wanted = name.trim();
    if (!wanted) return;
    const key = wanted.toLowerCase();
    const lookup = (lower: string) =>
      tags.find((t) => t.name.toLowerCase() === lower) ??
      client
        .getQueryData<{ id: string; name: string }[]>(keys.tags)
        ?.find((t) => t.name.toLowerCase() === lower) ??
      created.current.get(lower);
    const known = lookup(key);
    const matchesTag = (t: { id: string; name: string }) =>
      (known && t.id === known.id) || t.name.toLowerCase() === key;
    const had = row.tags.some(matchesTag);
    const tempId = `new:${key}`;
    const next = had
      ? row.tags.filter((t) => !matchesTag(t))
      : [...row.tags, known ?? { id: tempId, name: wanted }];
    change(
      had
        ? `Removed tag ${known?.name ?? wanted}`
        : `Tagged ${known?.name ?? wanted}`,
      [row.id],
      () => ({ tags: next }),
      async () => {
        const resolved: string[] = [];
        for (const t of next) {
          if (!t.id.startsWith("new:")) {
            if (!resolved.includes(t.id)) resolved.push(t.id);
            continue;
          }
          const lower = t.name.toLowerCase();
          let real = lookup(lower);
          if (!real) {
            const made = (await unwrap(
              api.POST("/api/v1/tags", { body: { name: t.name } }),
            )) as { id: string; name: string };
            real = { id: made.id, name: made.name ?? t.name };
            created.current.set(lower, real);
          }
          patchRows(client, new Set([row.id]), (current) => ({
            tags: current.tags.map((item) => (item.id === t.id ? real! : item)),
          }));
          if (!resolved.includes(real.id)) resolved.push(real.id);
        }
        return save(row.id, { tags: resolved })();
      },
    );
  }

  /**
   * `value` is a category id, a tag name or the note. With "Category" it may be
   * empty, for a transfer needs none; `type` is what the rows are to count as,
   * given only to change it.
   */
  return function edit(
    ids: string[] | "all",
    kind: Edit,
    value = "",
    type?: TxnType,
  ) {
    const chosen = new Set(ids === "all" ? rows.map((r) => r.id) : ids);
    const targets = rows.filter((r) => chosen.has(r.id));
    const one = ids !== "all" && ids.length === 1 ? targets[0] : undefined;
    if (one) {
      const question = one.typeReason === "unpaired-transfer" && waiting(one);
      if (kind === "Own account") return answer(one, false);
      if (kind === "Spending") return answer(one, true, value || undefined);
      if (kind === "Category") {
        const now = readType(one.type);
        const next = type ?? category(value)?.type ?? now;
        if (question && next === "regular")
          return answer(one, true, value || undefined);
        // Said even when it stays a transfer: that answers the question.
        if (question || next !== now) type = next;
      }
      if (kind === "Tag") return tag(one, value);
    }
    const count = ids === "all" ? (matches?.count ?? 0) : targets.length;
    if (!count) return;
    let body: Fields;
    let title: string;
    let patch: Patch | ((row: Item) => Patch);
    if (kind === "Mark reviewed") {
      // Naming the category seen: another may have been guessed since.
      const seen = one && value ? { categoryId: value } : {};
      body = { ...seen, reviewed: true };
      patch = { ...seen, ...answered };
      title = "Marked reviewed";
    } else if (kind === "Category") {
      // Filing a whole selection must not silently answer a transfer question.
      const settle =
        !!one ||
        !!type ||
        (ids !== "all" &&
          !targets.some((r) => r.typeReason === "unpaired-transfer"));
      const filed = value ? { categoryId: value } : {};
      body = {
        ...(type && { type }),
        ...filed,
        ...(settle && { reviewed: true }),
      };
      patch = (row) => ({
        ...(type && retyped(row, type)),
        ...filed,
        ...(settle && answered),
      });
      const under = value && `under ${category(value)?.name}`;
      title = type
        ? [typeNames[type], under].filter(Boolean).join(", ")
        : `Filed ${under}`;
    } else if (kind === "Exclude" && one?.excluded) {
      body = { excluded: false };
      patch = body;
      title = "Counted again";
    } else if (kind === "Exclude") {
      // Leaving it out of the totals is an answer too.
      body = { excluded: true, reviewed: true };
      patch = { excluded: true, ...answered };
      title = "Excluded";
    } else if (kind === "Note" && one) {
      body = { notes: value.trim() || null };
      patch = { notes: body.notes! };
      title = body.notes ? "Note saved" : "Note removed";
    } else return;
    change(
      one ? title : `${title}: ${many(count)}`,
      targets.map((r) => r.id),
      (row) => (typeof patch === "function" ? patch(row) : patch),
      one
        ? save(one.id, body)
        : () =>
            unwrap(
              api.POST("/api/v1/transactions/bulk", {
                body: {
                  ...body,
                  count,
                  ...(ids === "all"
                    ? { filters: matches!.filters }
                    : { ids: targets.map((r) => r.id) }),
                },
              }),
            ),
    );
  };
}

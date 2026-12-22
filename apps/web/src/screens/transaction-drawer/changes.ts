// The audit log of one transaction, said in plain words.
import { fullDate } from "../../lib/date.ts";
import type { Detail } from "./view.tsx";

export interface Logged {
  batchId: string;
  at: string;
  shared: boolean;
  actor: string;
  agent?: string | null;
  entity: string;
  rowId: string;
  field: string;
  before: string;
  after: string;
}

export const actors: Record<string, string> = {
  user: "You",
  rule: "A rule",
  agent: "Your agent",
  sync: "Bank sync",
};

export const typeNames: Record<string, string> = {
  regular: "Spending",
  income: "Income",
  transfer: "Transfer",
};

const time = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
});

/** "Mar 18, 2026, 9:12 AM", on the reader's clock. */
function when(at: string) {
  const date = new Date(at);
  const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((n) => String(n).padStart(2, "0"))
    .join("-");
  return `${fullDate(day)}, ${time.format(date)}`;
}

/** Newest first, one line for each change however many fields it touched. */
export function changeList(
  log: Logged[],
  categoryName: (id: string) => string | undefined,
  tagName: (id: string) => string | undefined,
): Detail["history"] {
  // Removing a tag logs only the link, so remember which tag each link holds.
  const tagOf = new Map(
    log
      .filter((c) => c.entity === "transaction_tags" && c.field === "tag_id")
      .map((c) => [c.rowId, JSON.parse(c.after) as string]),
  );
  const last = new Map<string, string>();
  // Tag links are created once and soft-deleted; any later change supersedes creation.
  const key = (c: Logged) =>
    c.entity === "transaction_tags"
      ? `${c.entity} ${c.rowId}`
      : `${c.entity} ${c.rowId} ${c.field}`;
  for (const c of log) last.set(key(c), c.batchId);

  function say(c: Logged): string | undefined {
    const before = JSON.parse(c.before);
    const after = JSON.parse(c.after);
    const tag = () => tagName(tagOf.get(c.rowId) ?? "") ?? "a tag";
    if (c.entity === "transaction_tags") {
      if (c.field === "tag_id") return `Added tag ${tag()}`;
      if (c.field === "deleted_at")
        return after ? `Removed tag ${tag()}` : `Restored tag ${tag()}`;
      return;
    }
    switch (c.field) {
      case "category_id":
        return after
          ? `Category: ${categoryName(after) ?? "a removed one"}`
          : "Category cleared";
      case "merchant":
        return before === after ? undefined : `Renamed to “${after}”`;
      case "notes":
        return !after ? "Note removed" : before ? "Note changed" : "Note added";
      case "user_type":
      case "rule_type":
        return after
          ? `Type: ${typeNames[after] ?? after}`
          : "Type worked out again";
      case "excluded":
        if (before === after) return;
        return after ? "Left out of totals" : "Counted in totals";
      case "reviewed":
        if (before === after) return;
        return after ? "Marked reviewed" : "Put back to review";
      case "spread_months":
        return after > 1 ? `Spread over ${after} months` : "Stopped spreading";
      case "$splits":
        return after.length
          ? `Split into ${after.length} parts`
          : "Split removed";
    }
  }

  const batches = new Map<string, Logged[]>();
  for (const c of log)
    batches.set(c.batchId, [...(batches.get(c.batchId) ?? []), c]);
  return [...batches].reverse().map(([id, fields]) => {
    const said = [...new Set(fields.map(say).filter((s) => !!s))];
    const first = fields[0]!;
    return {
      id,
      label: said.join(" · ") || "Changed",
      when: `${first.agent ?? actors[first.actor] ?? first.actor} · ${when(first.at)}`,
      shared: first.shared,
      // Worth undoing while something it set is still as it left it.
      undoable: fields.some((c) => last.get(key(c)) === id),
    };
  });
}

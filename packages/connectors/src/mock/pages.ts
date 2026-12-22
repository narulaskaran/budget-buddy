// Transaction changes as pages along one log: the history, newest first, then
// each step of the timeline. A cursor is a position in that log.
import type { Page, RemovedTransaction } from "../bank.ts";
import { toTransaction } from "../convert.ts";
import { BankError } from "../errors.ts";
import type { Faults } from "./faults.ts";
import type { Entry } from "./ledger.ts";
import { accountId, transactionRecord } from "./records.ts";
import type { Change } from "./timeline.ts";

export const PAGE_SIZE = 500;

export interface Content {
  added: Entry[];
  modified: Entry[];
  removed: Entry[];
}

const nothing = (): Content => ({ added: [], modified: [], removed: [] });

/** Newest first, as a first import arrives. */
export function historyPages(rows: Entry[]): Content[] {
  const pages: Content[] = [];
  for (let end = rows.length; end > 0; end -= PAGE_SIZE)
    pages.push({
      ...nothing(),
      added: rows.slice(Math.max(0, end - PAGE_SIZE), end),
    });
  return pages;
}

/** A removal comes a page before whatever replaces it. */
export const changePages = (change: Change): Content[] => [
  { ...nothing(), modified: change.modified, removed: change.removed },
  { ...nothing(), added: change.added },
];

export interface PagerOptions {
  /** Marks this mock's cursors, so it can refuse any other. */
  name: string;
  suffix: string;
  /** Answer empty once, then hand over one page before the rest. */
  emptyHistory: boolean;
  repeatPages: boolean;
  replayCursor: boolean;
}

export function pager(options: PagerOptions, faults: Faults) {
  const { name, suffix } = options;
  let early: "empty" | "recent" | "done" = options.emptyHistory
    ? "empty"
    : "done";
  let replayed = false;

  const cursorFor = (index: number): string => `${name}:${index}`;

  function read(cursor: string | null, visible: number): number {
    if (cursor === null || cursor === "") return 0;
    const index = Number(cursor.slice(name.length + 1));
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      index > visible ||
      cursor !== cursorFor(index)
    )
      throw new BankError("refused");
    return index;
  }

  const added = (entry: Entry) =>
    toTransaction(transactionRecord(entry, suffix));

  const removed = (entry: Entry): RemovedTransaction => {
    const record = {
      transaction_id: entry.id + suffix,
      account_id: accountId(entry.account, suffix),
    };
    return {
      providerId: record.transaction_id,
      providerAccountId: record.account_id,
      raw: record,
    };
  };

  return function page(cursor: string | null, log: Content[]): Page {
    if (early === "empty") {
      early = "recent";
      return {
        added: [],
        modified: [],
        removed: [],
        nextCursor: "",
        hasMore: false,
        history: "notReady",
      };
    }
    const visible = early === "recent" ? 1 : log.length;
    let index = read(cursor, visible);
    if (
      faults.current === "changedDuringPagination" &&
      index > 0 &&
      index < visible
    ) {
      faults.current = null; // the next pass reads cleanly
      throw new BankError("changedDuringPagination");
    }
    if (options.replayCursor && index === visible && !replayed) {
      replayed = true;
      index -= 1;
    }
    let content = log[index] ?? nothing();
    if (options.repeatPages && index > 0 && index < visible) {
      const before = log[index - 1]!;
      content = {
        added: [...before.added, ...content.added],
        modified: [...before.modified, ...content.modified],
        removed: [...before.removed, ...content.removed],
      };
    }
    const next = Math.min(index + 1, visible);
    const history = early === "recent" ? "initialComplete" : null;
    if (early === "recent" && next === visible) early = "done";
    return {
      added: content.added.map(added),
      modified: content.modified.map(added),
      removed: content.removed.map(removed),
      nextCursor: cursorFor(next),
      hasMore: next < visible,
      history: history ?? "historicalComplete",
    };
  };
}

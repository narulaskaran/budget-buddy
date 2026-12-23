// What the components take. Money is integer cents (negative is money out) and
// dates are YYYY-MM-DD. The API (backlog item 6 onward) will produce these.

export type { BackupCopy, Backups } from "@budget-buddy/api-client";

/**
 * A category's own colour, for its mark and chip; "other" is grey. Charts do not
 * use it: they colour by position, so that neighbours always differ.
 */
export type ChartColor = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | "other";

export interface Category {
  id: string;
  name: string;
  emoji: string;
  color: ChartColor;
}

export interface SplitPart {
  category: Category | null;
  amountCents: number;
}

/** A category an agent suggests. It counts for nothing until accepted. */
export interface Suggestion {
  category: Category;
  agent: string;
  reason: string | null;
}

export interface Txn {
  id: string;
  date: string;
  merchant: string;
  amountCents: number;
  account: string;
  category: Category | null;
  pending?: boolean;
  excluded?: boolean;
  transfer?: boolean;
  refund?: boolean;
  income?: boolean;
  needsReview?: boolean;
  recurring?: boolean;
  spreadMonths?: number;
  splits?: SplitPart[];
  /** An unpaired transfer waiting for "own account, or spending?". */
  question?: boolean;
  tags?: string[];
  note?: string;
  /** What a payment was for, in the words sent with it. */
  about?: string;
  /** Category ids this merchant usually gets, the likeliest first. */
  likely?: string[];
  suggestion?: Suggestion;
  /** Set for amounts that are not in dollars. */
  currency?: string;
}

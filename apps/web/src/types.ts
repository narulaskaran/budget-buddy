// What the components take. Money is integer cents (negative is money out) and
// dates are YYYY-MM-DD. The API produces these.

export type { BackupCopy, Backups } from "@budget-buddy/api-client";

/**
 * A category's own colour, for its mark and chip; "other" is grey. Charts do not
 * use it: they colour by position, so that neighbours always differ.
 */
export type ChartColor = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | "other";

/** What a transaction counts as. `regular` is spending, refunds included. */
export type TxnType = "regular" | "income" | "transfer";

export interface Category {
  id: string;
  name: string;
  emoji: string;
  color: ChartColor;
  /** Its group's. Only transactions of this type can be filed under it. */
  type: TxnType;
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

/** What Budget Buddy makes of a row, from how this person files things. */
export interface Guess {
  /** `transfer` when it looks like the person's own account. */
  type: TxnType;
  /** From 0 to 1. */
  sure: number;
  /** Always one of `type`. */
  category?: Category;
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
  /** What the bank says of it, when that is more than the name. */
  bankWords?: string;
  /** Category ids this merchant usually gets, the likeliest first. */
  likely?: string[];
  suggestion?: Suggestion;
  guess?: Guess;
  /** Set for amounts that are not in dollars. */
  currency?: string;
}

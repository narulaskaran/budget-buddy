// Ledger facts: what the database holds, as plain data. Money is integer cents,
// outflow negative. Dates are `YYYY-MM-DD`, months are `YYYY-MM`.

export type TransactionType = "regular" | "transfer" | "income";

export type AccountKind =
  | "checking"
  | "savings"
  | "cash"
  | "credit"
  | "loan"
  | "investment"
  | "property"
  | "other";

export interface Account {
  id: string;
  kind: AccountKind;
  currency: string;
  /** Signed contribution to net worth (debts negative). null means unknown. */
  balanceCents: number | null;
}

export interface Transaction {
  id: string;
  accountId: string;
  date: string;
  amountCents: number;
  merchant: string;
  pending: boolean;
  categoryId: string | null;
  categorySource?: "user" | "rule" | "agent" | "provider" | "none";
  /** Plaid's primary and detailed category, e.g. TRANSFER_OUT. */
  plaidPrimary?: string;
  plaidDetailed?: string;
  userType?: TransactionType;
  ruleType?: TransactionType;
  excluded?: boolean;
  deleted?: boolean;
  voided?: boolean;
  spreadMonths?: 1 | 3 | 6 | 12;
  /**
   * A Venmo payment, which an email says who it was to or from, so it is no
   * transfer of one's own. `unfiled`: some of it has no category yet. `moved`:
   * the bank's side of money going into or out of Venmo, which the payments
   * themselves already count.
   */
  payment?: "filed" | "unfiled" | "moved";
  /** On a posted row: the pending row it replaces. */
  pendingTransactionId?: string;
}

export interface Split {
  id: string;
  transactionId: string;
  categoryId: string | null;
  amountCents: number;
  excluded?: boolean;
  flagged?: boolean;
  /** The day it counts on, when that isn't the transaction's. */
  date?: string | null;
  /** The payment this part is, if the app split it up. */
  paymentId?: string | null;
}

export interface CategoryGroup {
  id: string;
  excluded?: boolean;
}

export interface Category {
  id: string;
  groupId: string;
  excluded?: boolean;
}

/** "From now on": applies from `fromMonth` until a later baseline. */
export interface BudgetBaseline {
  categoryId: string;
  fromMonth: string;
  amountCents: number;
}

/** "This month only". */
export interface BudgetOverride {
  categoryId: string;
  month: string;
  amountCents: number;
}

export interface Rollover {
  categoryId: string;
  startMonth: string;
}

/**
 * One expected payment. A bill has a negative amount; an expected credit (such
 * as a roommate's half) is its own occurrence with a positive amount.
 */
export interface Occurrence {
  id: string;
  recurringId: string;
  dueDate: string;
  amountCents: number;
  categoryId: string | null;
  skipped?: boolean;
  /** Expected pay. It never lowers what bills still cost. */
  income?: boolean;
  /**
   * A share left out as the bill is paid: it lowers the bill still to come, and
   * nobody is expected to pay it back.
   */
  leftOut?: boolean;
  matchedTransactionId?: string;
}

/**
 * Investment transactions do not belong here: they feed investment views only,
 * never spending.
 */
export interface Facts {
  accounts: Account[];
  groups: CategoryGroup[];
  categories: Category[];
  transactions: Transaction[];
  splits: Split[];
  baselines: BudgetBaseline[];
  overrides: BudgetOverride[];
  rollovers: Rollover[];
  occurrences: Occurrence[];
  budgetingOff?: boolean;
  averageWindow?: number;
  /** When bank history starts. Without it, the earliest transaction's date. */
  historyStartDate?: string;
  /**
   * Where the owner wants their data to start. Transactions dated earlier make
   * no lines and count nowhere, though typing still reads them.
   */
  startDate?: string;
}

// Shapes of the worked-example data. Every value is plain JSON; `note` shows the
// hand arithmetic behind the expected cents.
import type {
  AccountKind,
  Facts,
  Transaction,
  TransactionType,
} from "../types.ts";

export interface ExpectedMonth {
  netSpendCents?: number;
  nonRecurringSpendCents?: number;
  recurringPaidCents?: number;
  recurringExpectedCents?: number;
  spentToDateCents?: number;
  budgetCents?: number | null;
  freeToSpendCents?: number | null;
  paceCeilingCents?: number | null;
  unbudgetedSpendCents?: number;
  unansweredOutCents?: number;
  unansweredInCents?: number;
  averageCents?: number | null;
  averagePaceCents?: number | null;
  averageMonths?: string[];
}

export interface ExpectedLine {
  transactionId: string;
  budgetDate: string;
  cashDate: string;
  amountCents: number;
  categoryId: string | null;
}

export interface ExpectedType {
  type: TransactionType;
  needsReview?: boolean;
  pairedWith?: string;
  refundOf?: string;
}

export interface Expected {
  /** Month the `month` and `categories` values describe. Defaults to asOf's month. */
  monthOf?: string;
  month?: ExpectedMonth;
  /** Effective budget per category id. */
  effectiveCents?: Record<string, number>;
  types?: Record<string, ExpectedType>;
  /** Every ledger line, ordered by budget date, transaction, split. */
  lines?: ExpectedLine[];
  netWorth?: {
    totalCents: number;
    unknownAccountIds: string[];
    foreignAccountIds: string[];
  };
}

export interface Step {
  label: string;
  asOf: string;
  facts: Facts;
  /** What investment accounts hold. No total reads it. */
  holdings?: { accountId: string; valueCents: number }[];
  expected: Expected;
}

export interface Scenario {
  name: string;
  note: string;
  steps: Step[];
}

export interface AmountConversion {
  name: string;
  plaidAmount: number;
  cents: number;
}

export interface BalanceConversion {
  name: string;
  accountKind: AccountKind;
  plaidCurrent: number | null;
  cents: number | null;
}

export interface PendingCase {
  name: string;
  note: string;
  removedPending: Transaction[];
  posted: Transaction[];
  expected: {
    carry: { pendingId: string; postedId: string; via: "link" | "match" }[];
    ask: { pendingId: string; candidateIds: string[] }[];
    unmatched: string[];
  };
}

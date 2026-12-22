import { inspect } from "node:util";
import type { Account, Transaction } from "@budget-buddy/domain";

export class AccessToken {
  #value: string;
  constructor(value: string) {
    if (!value.trim()) throw new Error("Missing access token");
    this.#value = value;
  }
  reveal() {
    return this.#value;
  }
  toString() {
    return "[hidden]";
  }
  toJSON() {
    return this.toString();
  }
  [inspect.custom]() {
    return this.toString();
  }
}

const actions = {
  loginNeeded: "Open repair and sign in again.",
  consentExpired: "Open repair and renew access.",
  historyNotReady: "Wait for history and sync again.",
  changedDuringPagination:
    "Discard these pages and restart from the saved cursor.",
  rateLimited: "Wait for the retry interval before syncing again.",
  temporarilyDown: "Try again later.",
  refused: "Check the request and account permissions.",
};
export type Failure = keyof typeof actions;
export class BankError extends Error {
  readonly kind: Failure;
  readonly retryAfterMs: number | null;
  constructor(kind: Failure, wait = 60000) {
    super(actions[kind]);
    this.kind = kind;
    if (kind === "rateLimited" && (!Number.isSafeInteger(wait) || wait <= 0))
      throw new Error("Invalid retry interval");
    this.retryAfterMs = kind === "rateLimited" ? wait : null;
  }
}

// Implementations pass the derived signal through to every HTTP request.
export async function bounded<T>(
  signal: AbortSignal,
  work: (signal: AbortSignal) => Promise<T>,
  ms = 30000,
): Promise<T> {
  const stop = AbortSignal.any([signal, AbortSignal.timeout(ms)]);
  stop.throwIfAborted();
  let cancel = () => {};
  const aborted = new Promise<never>((_, reject) => {
    cancel = () =>
      reject(signal.aborted ? signal.reason : new BankError("temporarilyDown"));
    stop.addEventListener("abort", cancel, { once: true });
  });
  try {
    return await Promise.race([work(stop), aborted]);
  } finally {
    stop.removeEventListener("abort", cancel);
  }
}

export type Product = "bank" | "investment";
export function linkOptions(mode: Product | "repair") {
  const transactions = { days_requested: 730 as const };
  if (mode === "repair")
    return { transactions, update: { account_selection_enabled: true } };
  if (mode !== "bank" && mode !== "investment") throw new BankError("refused");
  const bank = mode === "bank";
  return {
    transactions,
    products: [bank ? "transactions" : "investments"],
    optional_products: [bank ? "investments" : "transactions", "liabilities"],
  };
}
type Link = { linkToken: string; expiresAt: string };
type Raw = { raw: Readonly<Record<string, unknown>> };
export type BankAccount = Account &
  Raw & { name: string; mask: string | null; asOf: string | null };
export type Row = Pick<
  Transaction,
  | "id"
  | "accountId"
  | "date"
  | "amountCents"
  | "merchant"
  | "pending"
  | "categoryId"
  | "plaidPrimary"
  | "plaidDetailed"
  | "pendingTransactionId"
> &
  Raw & { description: string };
export type Page = {
  added: Row[];
  modified: Row[];
  removed: (Raw & { id: string })[];
  nextCursor: string;
  hasMore: boolean;
  history:
    | "NOT_READY"
    | "INITIAL_UPDATE_COMPLETE"
    | "HISTORICAL_UPDATE_COMPLETE"
    | "TRANSACTIONS_UPDATE_STATUS_UNKNOWN";
};
export type Security = Raw & {
  id: string;
  name: string | null;
  ticker: string | null;
};
export type Holding = Raw & {
  accountId: string;
  securityId: string;
  quantity: number;
  valueCents: number | null;
  currency: string | null;
  priceCents: number | null;
  asOf: string | null;
};
export type Activity = Raw & {
  id: string;
  accountId: string;
  securityId: string | null;
  date: string;
  amountCents: number;
  quantity: number | null;
  type: string;
  subtype: string | null;
  feesCents: number | null;
  currency: string | null;
};
export type Status = Raw & {
  institutionId: string | null;
  consentExpiresAt: string | null;
  error: BankError | null;
};
export interface Connector {
  startLink(product: Product, signal: AbortSignal): Promise<Link>;
  startRepair(token: AccessToken, signal: AbortSignal): Promise<Link>;
  exchange(
    publicToken: string,
    signal: AbortSignal,
  ): Promise<{ itemId: string; accessToken: AccessToken }>;
  sync(
    token: AccessToken,
    cursor: string | null,
    signal: AbortSignal,
  ): Promise<Page>;
  accounts(token: AccessToken, signal: AbortSignal): Promise<BankAccount[]>;
  holdings(
    token: AccessToken,
    signal: AbortSignal,
  ): Promise<{ holdings: Holding[]; securities: Security[] }>;
  // Inclusive calendar bounds. Collect all offsets internally.
  investments(
    token: AccessToken,
    start: string,
    end: string,
    signal: AbortSignal,
  ): Promise<{ transactions: Activity[]; securities: Security[] }>;
  status(token: AccessToken, signal: AbortSignal): Promise<Status>;
  remove(token: AccessToken, signal: AbortSignal): Promise<void>;
}

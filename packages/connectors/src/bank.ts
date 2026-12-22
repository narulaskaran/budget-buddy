// The one interface to a bank provider. Money is signed integer cents (outflow
// and debt negative), dates are `YYYY-MM-DD` text, unknown is null. A connector
// converts the provider's signs and decimals; nothing past it sees them. `raw`
// is the provider's own record, unchanged and without tokens.
//
// IDs here are the provider's. The app gives each record its own UUID.
import type { AccountKind } from "@budget-buddy/domain";
import type { BankError } from "./errors.ts";
import type { Product } from "./link.ts";
import type { AccessToken } from "./token.ts";

export interface Raw {
  raw: Readonly<Record<string, unknown>>;
}

export interface LinkSession {
  linkToken: string;
  /** A timestamp. */
  expiresAt: string;
}

/**
 * What Link hands the browser on success, before any exchange. The server
 * compares it with existing connections to catch a second link of the same
 * bank (SPEC 3.2), then asks before spending a slot.
 */
export interface LinkSuccess {
  publicToken: string;
  institutionId: string | null;
  institutionName: string | null;
  accounts: {
    providerAccountId: string;
    name: string;
    mask: string | null;
    kind: AccountKind;
  }[];
}

export interface Exchange {
  itemId: string;
  accessToken: AccessToken;
}

export interface BankAccount extends Raw {
  providerAccountId: string;
  name: string;
  officialName: string | null;
  mask: string | null;
  kind: AccountKind;
  /** ISO code, the provider's own code if it has no ISO one, else `XXX`. */
  currency: string;
  /** Signed contribution to net worth. */
  balanceCents: number | null;
  /** Money or credit free to use. Not a debt, so not negated. */
  availableCents: number | null;
  creditLimitCents: number | null;
  /** The date the balance was read, which may be cached. */
  asOf: string | null;
}

export interface BankTransaction extends Raw {
  providerId: string;
  providerAccountId: string;
  date: string;
  amountCents: number;
  merchant: string;
  /** The bank's own description. */
  description: string;
  pending: boolean;
  /** On a posted row: the pending row it replaces. */
  pendingProviderId: string | null;
  plaidPrimary: string | null;
  plaidDetailed: string | null;
}

export interface RemovedTransaction extends Raw {
  providerId: string;
  providerAccountId: string;
}

export type HistoryStatus =
  "notReady" | "initialComplete" | "historicalComplete" | "unknown";

/**
 * One page of changes. Read pages until `hasMore` is false, then save the data
 * with the last `nextCursor` in one step. On `changedDuringPagination`, throw
 * the pages away and start again from the cursor the first one was asked with.
 */
export interface Page {
  added: BankTransaction[];
  modified: BankTransaction[];
  removed: RemovedTransaction[];
  /** May be empty while history is not ready. */
  nextCursor: string;
  hasMore: boolean;
  history: HistoryStatus;
}

export interface Security extends Raw {
  providerSecurityId: string;
  name: string | null;
  ticker: string | null;
  currency: string | null;
  cashEquivalent: boolean;
}

/** One per account and security; a connector adds up a provider's lots. */
export interface Holding extends Raw {
  providerAccountId: string;
  providerSecurityId: string;
  /** A plain decimal, such as `12.5`: shares are not money. */
  quantity: string | null;
  priceCents: number | null;
  valueCents: number | null;
  costBasisCents: number | null;
  currency: string | null;
  /** The date the price was current. */
  asOf: string | null;
}

export interface Portfolio {
  holdings: Holding[];
  securities: Security[];
}

export interface InvestmentTransaction extends Raw {
  providerId: string;
  providerAccountId: string;
  providerSecurityId: string | null;
  date: string;
  name: string;
  /** Cash in is positive, cash out negative. */
  amountCents: number;
  /** As the provider signs it: a sale is negative. */
  quantity: string | null;
  priceCents: number | null;
  feesCents: number | null;
  type: string;
  subtype: string | null;
  currency: string | null;
}

export interface InvestmentHistory {
  transactions: InvestmentTransaction[];
  securities: Security[];
}

export interface ConnectionStatus extends Raw {
  institutionId: string | null;
  institutionName: string | null;
  /** A timestamp; null when the bank sets no expiry. */
  consentExpiresAt: string | null;
  /** When the provider last fetched transactions from the bank. */
  lastUpdatedAt: string | null;
  /** What is wrong with the connection, if anything. */
  error: BankError | null;
}

/**
 * Every call takes the caller's abort signal and has its own time limit. A
 * provider failure rejects with a `BankError`.
 */
export interface Connector {
  startLink(product: Product, signal: AbortSignal): Promise<LinkSession>;
  /** Update mode: the same item and access token, with account selection. */
  startRepair(token: AccessToken, signal: AbortSignal): Promise<LinkSession>;
  exchange(publicToken: string, signal: AbortSignal): Promise<Exchange>;
  /** `cursor` is null for the first page ever. */
  syncPage(
    token: AccessToken,
    cursor: string | null,
    signal: AbortSignal,
  ): Promise<Page>;
  accounts(token: AccessToken, signal: AbortSignal): Promise<BankAccount[]>;
  holdings(token: AccessToken, signal: AbortSignal): Promise<Portfolio>;
  /**
   * Everything in the `HISTORY_DAYS` before `today`, all offsets collected.
   * There is no shorter range to ask for.
   */
  investmentHistory(
    token: AccessToken,
    today: string,
    signal: AbortSignal,
  ): Promise<InvestmentHistory>;
  status(token: AccessToken, signal: AbortSignal): Promise<ConnectionStatus>;
  /** Permanent. The slot is not returned. */
  remove(token: AccessToken, signal: AbortSignal): Promise<void>;
}

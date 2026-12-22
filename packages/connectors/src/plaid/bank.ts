// The Plaid connector. Signs and decimals are converted by `convert.ts`.
import type { AccountKind } from "@budget-buddy/domain";
import type {
  BankAccount,
  Connector,
  Holding,
  HistoryStatus,
  InvestmentTransaction,
  LinkSession,
  Page,
  Security,
} from "../bank.ts";
import { addDays } from "../calendar.ts";
import {
  decimalText,
  toAccount,
  toHolding,
  toInvestmentTransaction,
  toSecurity,
  toTransaction,
  type ProviderAccount,
  type ProviderHolding,
  type ProviderInvestmentTransaction,
  type ProviderSecurity,
  type ProviderTransaction,
} from "../convert.ts";
import { DEFAULT_TIMEOUT_MS, withDeadline } from "../deadline.ts";
import { BankError } from "../errors.ts";
import { HISTORY_DAYS, linkOptions, type Product } from "../link.ts";
import { AccessToken } from "../token.ts";
import { call, failureKind, type Json, type Log } from "./call.ts";
import type { HostOptions } from "./host.ts";

export interface PlaidBankOptions extends HostOptions {
  /** `YYYY-MM-DD`, for a balance Plaid gives no time for. */
  today: () => string;
  log?: Log;
  timeoutMs?: number;
}

/** A lost exchange reply can cost a slot, so it is given longer. */
const EXCHANGE_TIMEOUT_MS = 90_000;
/** Many offsets, and Plaid may fetch on the first. */
const HISTORY_TIMEOUT_MS = 150_000;
const PAGE_SIZE = 500;
const OFFSET_LIMIT = 200;

/** The item has nothing of this product to give. */
const NOT_OFFERED = new Set([
  "NO_ACCOUNTS",
  "PRODUCTS_NOT_SUPPORTED",
  "PRODUCT_NOT_ENABLED",
  "ADDITIONAL_CONSENT_REQUIRED",
  "INVALID_PRODUCT",
]);
const NO_INVESTMENTS = new Set([
  ...NOT_OFFERED,
  "NO_INVESTMENT_ACCOUNTS",
  "PRODUCT_NOT_READY",
]);

const HISTORY: Record<string, HistoryStatus> = {
  NOT_READY: "notReady",
  INITIAL_UPDATE_COMPLETE: "initialComplete",
  HISTORICAL_UPDATE_COMPLETE: "historicalComplete",
};

/** A reply without what was asked for is a failed call. */
function list<T>(data: Json, key: string): T[] {
  const value = data[key];
  if (!Array.isArray(value)) throw new BankError("temporarilyDown");
  return value as T[];
}

function word(data: Json, key: string): string {
  const value = data[key];
  if (typeof value !== "string" || !value)
    throw new BankError("temporarilyDown");
  return value;
}

export function accountKind(type: string, subtype: string | null): AccountKind {
  if (type === "credit" || type === "loan") return type;
  if (type === "investment" || type === "brokerage") return "investment";
  if (type !== "depository") return "other";
  if (["savings", "money market", "cd", "hsa"].includes(subtype ?? ""))
    return "savings";
  if (["cash management", "prepaid", "paypal", "ebt"].includes(subtype ?? ""))
    return "cash";
  return "checking";
}

/** Adds plain decimals exactly; unknown if any part is unknown. */
function addDecimals(values: (string | null)[]): string | null {
  if (values.some((value) => value === null)) return null;
  const parts = (values as string[]).map((value) => value.split("."));
  const places = Math.max(...parts.map(([, f = ""]) => f.length));
  const total = parts.reduce(
    (sum, [whole, fraction = ""]) =>
      sum + BigInt(whole + fraction.padEnd(places, "0")),
    0n,
  );
  const digits = String(total < 0n ? -total : total).padStart(places + 1, "0");
  const cut = digits.length - places;
  const tail = digits.slice(cut).replace(/0+$/, "");
  return (
    (total < 0n ? "-" : "") + digits.slice(0, cut) + (tail ? "." + tail : "")
  );
}

const addCents = (values: (number | null)[]): number | null =>
  values.some((value) => value === null)
    ? null
    : (values as number[]).reduce((sum, value) => sum + value, 0);

/** Several lots of one security are one holding. */
export function combineLots(lots: ProviderHolding[]): Holding[] {
  const groups = new Map<string, ProviderHolding[]>();
  for (const lot of lots) {
    const key = JSON.stringify([lot.account_id, lot.security_id]);
    const group = groups.get(key);
    if (group) group.push(lot);
    else groups.set(key, [lot]);
  }
  return [...groups.values()].map((group) => {
    const holdings = group.map(toHolding);
    const first = holdings[0]!;
    if (group.length === 1) return first;
    return {
      ...first,
      quantity: addDecimals(group.map((lot) => decimalText(lot.quantity))),
      valueCents: addCents(holdings.map((h) => h.valueCents)),
      costBasisCents: addCents(holdings.map((h) => h.costBasisCents)),
      raw: { lots: group },
    };
  });
}

export function plaidBank(options: PlaidBankOptions): Connector {
  const log = options.log ?? ((line: string) => console.log(line));
  const run = <T>(
    signal: AbortSignal,
    work: (post: (path: string, body: Json) => Promise<Json>) => Promise<T>,
    ms = options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  ) =>
    withDeadline(
      signal,
      (stop) => work((path, body) => call(options, log, path, body, stop)),
      ms,
    );

  /** The answer, or null when the item has nothing of this kind. */
  async function offered(
    codes: ReadonlySet<string>,
    request: Promise<Json>,
  ): Promise<Json | null> {
    try {
      return await request;
    } catch (error) {
      if (error instanceof BankError && codes.has(error.providerCode ?? ""))
        return null;
      throw error;
    }
  }

  const linkToken = (signal: AbortSignal, body: Json): Promise<LinkSession> =>
    run(signal, async (post) => {
      const data = await post("/link/token/create", {
        client_name: "Budget Buddy",
        language: "en",
        country_codes: ["US"],
        user: { client_user_id: "budget-buddy" },
        ...body,
      });
      return {
        linkToken: word(data, "link_token"),
        expiresAt: word(data, "expiration"),
      };
    });

  return {
    startLink: (product: Product, signal) =>
      linkToken(signal, { ...linkOptions(product) }),
    startRepair: (token, signal) =>
      linkToken(signal, {
        access_token: token.reveal(),
        ...linkOptions("repair"),
      }),

    exchange: (publicToken, signal) =>
      run(
        signal,
        async (post) => {
          const data = await post("/item/public_token/exchange", {
            public_token: publicToken,
          });
          return {
            itemId: word(data, "item_id"),
            accessToken: new AccessToken(word(data, "access_token")),
          };
        },
        options.timeoutMs ?? EXCHANGE_TIMEOUT_MS,
      ),

    syncPage: (token, cursor, signal) =>
      run(signal, async (post): Promise<Page> => {
        const data = await offered(
          NOT_OFFERED,
          post("/transactions/sync", {
            access_token: token.reveal(),
            ...(cursor ? { cursor } : {}),
            count: PAGE_SIZE,
            options: {
              include_original_description: true,
              // Without this an item not yet set up gets 90 days, for good.
              ...(cursor ? {} : { days_requested: HISTORY_DAYS }),
            },
          }),
        );
        if (!data)
          return {
            added: [],
            modified: [],
            removed: [],
            nextCursor: cursor ?? "",
            hasMore: false,
            history: "historicalComplete",
          };
        if (typeof data.next_cursor !== "string")
          throw new BankError("temporarilyDown");
        return {
          added: list<ProviderTransaction>(data, "added").map(toTransaction),
          modified: list<ProviderTransaction>(data, "modified").map(
            toTransaction,
          ),
          removed: list<{ transaction_id: string; account_id: string }>(
            data,
            "removed",
          ).map((row) => ({
            providerId: row.transaction_id,
            providerAccountId: row.account_id,
            raw: row as unknown as Json,
          })),
          nextCursor: data.next_cursor,
          hasMore: data.has_more === true,
          history:
            HISTORY[String(data.transactions_update_status)] ?? "unknown",
        };
      }),

    accounts: (token, signal) =>
      run(signal, async (post): Promise<BankAccount[]> => {
        const data = await post("/accounts/get", {
          access_token: token.reveal(),
        });
        return list<ProviderAccount>(data, "accounts").map((account) => {
          const updated = (
            account.balances as { last_updated_datetime?: string | null }
          ).last_updated_datetime;
          return toAccount(
            account,
            accountKind(account.type, account.subtype),
            updated ? updated.slice(0, 10) : options.today(),
          );
        });
      }),

    holdings: (token, signal) =>
      run(signal, async (post) => {
        const data = await offered(
          NO_INVESTMENTS,
          post("/investments/holdings/get", { access_token: token.reveal() }),
        );
        if (!data) return { holdings: [], securities: [] };
        return {
          holdings: combineLots(list(data, "holdings")),
          securities: list<ProviderSecurity>(data, "securities").map(
            toSecurity,
          ),
        };
      }),

    investmentHistory: (token, today, signal) =>
      run(
        signal,
        async (post) => {
          let start: string;
          try {
            start = addDays(today, -HISTORY_DAYS);
          } catch {
            throw new BankError("refused");
          }
          const rows = new Map<string, InvestmentTransaction>();
          const securities = new Map<string, Security>();
          let offset = 0;
          for (let n = 0; ; n++) {
            if (n === OFFSET_LIMIT) throw new BankError("temporarilyDown");
            const data = await offered(
              NO_INVESTMENTS,
              post("/investments/transactions/get", {
                access_token: token.reveal(),
                start_date: start,
                end_date: today,
                options: { count: PAGE_SIZE, offset, async_update: true },
              }),
            );
            if (!data) break;
            const page = list<ProviderInvestmentTransaction>(
              data,
              "investment_transactions",
            );
            for (const row of page.map(toInvestmentTransaction))
              rows.set(row.providerId, row);
            for (const security of list<ProviderSecurity>(data, "securities"))
              securities.set(security.security_id, toSecurity(security));
            offset += page.length;
            const total = data.total_investment_transactions;
            if (typeof total !== "number")
              throw new BankError("temporarilyDown");
            if (offset >= total) break;
            if (!page.length) throw new BankError("temporarilyDown");
          }
          return {
            transactions: [...rows.values()],
            securities: [...securities.values()],
          };
        },
        options.timeoutMs ?? HISTORY_TIMEOUT_MS,
      ),

    status: (token, signal) =>
      run(signal, async (post) => {
        const data = await post("/item/get", { access_token: token.reveal() });
        const item = data.item as Json | undefined;
        if (!item) throw new BankError("temporarilyDown");
        const updated = (
          data.status as { transactions?: Json | null } | undefined | null
        )?.transactions?.last_successful_update;
        const problem = item.error as Json | null | undefined;
        const optional = (value: unknown) =>
          typeof value === "string" ? value : null;
        return {
          institutionId: optional(item.institution_id),
          institutionName: optional(item.institution_name),
          consentExpiresAt: optional(item.consent_expiration_time),
          lastUpdatedAt: optional(updated),
          error: problem
            ? new BankError(failureKind(400, problem), {
                providerCode: String(problem.error_code),
              })
            : null,
          raw: item,
        };
      }),

    remove: (token, signal) =>
      run(signal, async (post) => {
        await post("/item/remove", { access_token: token.reveal() });
      }),
  };
}

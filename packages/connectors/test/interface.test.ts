import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { inspect } from "node:util";
import { describe, expect, it, vi } from "vitest";
import {
  AccessToken,
  BankError,
  DEFAULT_RETRY_MS,
  DEFAULT_TIMEOUT_MS,
  decimalText,
  FAILURE_KINDS,
  HISTORY_DAYS,
  linkOptions,
  toAccount,
  toHolding,
  toSecurity,
  toInvestmentTransaction,
  toTransaction,
  withDeadline,
  type Product,
  type ProviderAccount,
  type ProviderTransaction,
} from "../src/index.ts";
import { signal } from "./helpers.ts";

describe("access token", () => {
  const token = new AccessToken("secret-value");

  it("prints as [hidden] everywhere", () => {
    const printed = [
      inspect(token),
      inspect({ deep: [token] }),
      String(token),
      `${token}`,
      "" + (token as unknown as string),
      JSON.stringify({ token }),
      new Error(`failed with ${token}`).message,
      inspect(Object.entries(token)),
    ];
    for (const text of printed) expect(text).not.toContain("secret-value");
    expect(JSON.stringify(token)).toBe('"[hidden]"');
    expect(inspect(token)).toBe("[hidden]");
    expect(token.reveal()).toBe("secret-value");
  });

  it("cannot be empty", () => {
    expect(() => new AccessToken("  ")).toThrow("Missing access token");
  });
});

describe("failures", () => {
  it("are a closed set, each saying what to do", () => {
    expect(FAILURE_KINDS).toEqual([
      "loginNeeded",
      "consentExpired",
      "historyNotReady",
      "changedDuringPagination",
      "rateLimited",
      "temporarilyDown",
      "refused",
    ]);
    const messages = FAILURE_KINDS.map((kind) => new BankError(kind).message);
    expect(new Set(messages).size).toBe(FAILURE_KINDS.length);
    for (const message of messages)
      expect(message.split(" ").length).toBeGreaterThan(5);
  });

  it("carry a wait only when rate limited", () => {
    expect(new BankError("rateLimited").retryAfterMs).toBe(DEFAULT_RETRY_MS);
    expect(new BankError("rateLimited", { retryAfterMs: 5 }).retryAfterMs).toBe(
      5,
    );
    expect(new BankError("refused", { retryAfterMs: 5 }).retryAfterMs).toBe(
      null,
    );
    for (const retryAfterMs of [0, -1, 1.5])
      expect(() => new BankError("rateLimited", { retryAfterMs })).toThrow(
        "Invalid retry interval",
      );
  });
});

describe("link options", () => {
  it("always ask for 730 days", () => {
    expect(HISTORY_DAYS).toBe(730);
    for (const mode of ["bank", "investment", "repair"] as const)
      expect(linkOptions(mode).transactions).toEqual({ days_requested: 730 });
  });

  it("offer the two product choices of the spec", () => {
    expect(linkOptions("bank")).toMatchObject({
      products: ["transactions"],
      optional_products: ["investments", "liabilities"],
    });
    expect(linkOptions("investment")).toMatchObject({
      products: ["investments"],
      optional_products: ["transactions", "liabilities"],
    });
  });

  it("repair with account selection and no products", () => {
    expect(linkOptions("repair")).toEqual({
      transactions: { days_requested: 730 },
      update: { account_selection_enabled: true },
    });
    expect(() => linkOptions("other" as Product)).toThrow(BankError);
  });
});

const transaction: ProviderTransaction = {
  transaction_id: "a",
  account_id: "b",
  date: "2026-01-02",
  name: "SHOP 123",
  original_description: "SHOP 123 ORIGINAL",
  merchant_name: "Shop",
  amount: 19.99,
  iso_currency_code: "USD",
  pending: false,
  pending_transaction_id: null,
  personal_finance_category: null,
};

const account: ProviderAccount = {
  account_id: "b",
  name: "Card",
  official_name: null,
  mask: null,
  type: "credit",
  subtype: null,
  balances: {
    current: 19.99,
    available: 80.01,
    limit: 100,
    iso_currency_code: null,
    unofficial_currency_code: null,
  },
};

const lot = {
  account_id: "a",
  security_id: "s",
  quantity: 1,
  institution_price: 1,
  institution_price_as_of: null,
  institution_value: 1,
  cost_basis: null,
  iso_currency_code: "USD",
};
const trade = {
  investment_transaction_id: "t",
  account_id: "a",
  security_id: "s",
  date: "2026-03-01",
  name: "Buy",
  amount: 1,
  quantity: 1,
  price: 1,
  fees: null,
  type: "buy",
  subtype: null,
  iso_currency_code: "USD",
};

describe("conversion", () => {
  it("negates amounts and rounds, leaving the record unchanged", () => {
    const row = toTransaction(transaction);
    expect(row).toMatchObject({
      amountCents: -1999,
      merchant: "Shop",
      description: "SHOP 123 ORIGINAL",
      plaidPrimary: null,
      plaidDetailed: null,
      pendingProviderId: null,
    });
    expect(row.raw).toBe(transaction);
    expect(row.raw).toMatchObject({ amount: 19.99 });
    const bare = toTransaction({
      ...transaction,
      merchant_name: null,
      original_description: null,
      amount: -1.005,
    });
    expect(bare).toMatchObject({
      amountCents: 101,
      merchant: "SHOP 123",
      description: "SHOP 123",
    });
    const blank = {
      ...transaction,
      merchant_name: "",
      original_description: " ",
    };
    expect(toTransaction(blank)).toMatchObject({
      merchant: "SHOP 123",
      description: "SHOP 123",
    });
    expect(toTransaction({ ...blank, name: "" })).toMatchObject({
      merchant: "Unknown",
      description: "Unknown",
    });
  });

  it("negates debt balances only, and keeps unknown unknown", () => {
    expect(toAccount(account, "credit", null)).toMatchObject({
      balanceCents: -1999,
      availableCents: 8001,
      creditLimitCents: 10000,
      currency: "XXX",
      asOf: null,
    });
    expect(toAccount(account, "loan", null).balanceCents).toBe(-1999);
    expect(toAccount(account, "checking", null).balanceCents).toBe(1999);
    const unknown = {
      ...account,
      balances: {
        ...account.balances,
        current: null,
        available: null,
        limit: null,
        unofficial_currency_code: "BTC",
      },
    };
    expect(toAccount(unknown, "credit", null)).toMatchObject({
      balanceCents: null,
      availableCents: null,
      creditLimitCents: null,
      currency: "BTC",
    });
  });

  it("negates investment amounts and keeps quantities' signs", () => {
    const row = toInvestmentTransaction({
      investment_transaction_id: "i",
      account_id: "b",
      security_id: null,
      date: "2026-01-02",
      name: "Sell",
      amount: -10.5,
      quantity: -0.0000001,
      price: null,
      fees: null,
      type: "sell",
      subtype: null,
      iso_currency_code: "USD",
    });
    expect(row).toMatchObject({
      amountCents: 1050,
      quantity: "-0.0000001",
      priceCents: null,
      feesCents: null,
      providerSecurityId: null,
    });
  });

  it("keeps each field of holdings and securities", () => {
    expect(
      toSecurity({
        security_id: "s",
        name: null,
        ticker_symbol: "T",
        iso_currency_code: null,
        is_cash_equivalent: null,
      }),
    ).toMatchObject({
      providerSecurityId: "s",
      name: null,
      ticker: "T",
      currency: null,
      cashEquivalent: false,
    });
    expect(
      toHolding({
        account_id: "a",
        security_id: "s",
        quantity: null,
        institution_price: 1.005,
        institution_price_as_of: null,
        institution_value: null,
        cost_basis: 2.5,
        iso_currency_code: "USD",
      }),
    ).toMatchObject({
      quantity: null,
      priceCents: 101,
      valueCents: null,
      costBasisCents: 250,
      asOf: null,
    });
  });

  it.each(["2026-02-30", "2026-13-01", "yesterday", ""])(
    "refuses %j as a date",
    (date) => {
      expect(() => toTransaction({ ...transaction, date })).toThrow();
      expect(() =>
        toHolding({ ...lot, institution_price_as_of: date }),
      ).toThrow();
      expect(() => toInvestmentTransaction({ ...trade, date })).toThrow();
    },
  );

  it("writes quantities without exponents", () => {
    expect(decimalText(12.5)).toBe("12.5");
    expect(decimalText(0)).toBe("0");
    expect(decimalText(1.5e-7)).toBe("0.00000015");
    expect(decimalText(-2.5e-12)).toBe("-0.0000000000025");
    expect(decimalText(1e21)).toBe("1000000000000000000000");
    expect(decimalText(null)).toBeNull();
    expect(() => decimalText(Number.NaN)).toThrow();
  });
});

describe("time limit", () => {
  const forever = () => new Promise<never>(() => {});

  it("defaults to thirty seconds", async () => {
    expect(DEFAULT_TIMEOUT_MS).toBe(30_000);
    const timeout = vi.spyOn(globalThis, "setTimeout");
    await withDeadline(signal, async () => 1);
    expect(timeout).toHaveBeenLastCalledWith(expect.any(Function), 30_000);
    timeout.mockRestore();
  });

  it("leaves no timer behind, whether the call works or fails", async () => {
    vi.useFakeTimers();
    try {
      await withDeadline(signal, async () => 1);
      await expect(
        withDeadline(signal, () => Promise.reject(new Error("no"))),
      ).rejects.toThrow("no");
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ends a hung call as temporarily down", async () => {
    await expect(withDeadline(signal, forever, 5)).rejects.toMatchObject({
      kind: "temporarilyDown",
    });
  });

  it("aborts the work's signal, so requests stop", async () => {
    let seen: AbortSignal | undefined;
    const caller = new AbortController();
    const result = withDeadline(caller.signal, (stop) => {
      seen = stop;
      return forever();
    });
    caller.abort();
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(seen?.aborted).toBe(true);
    let limited: AbortSignal | undefined;
    await expect(
      withDeadline(
        signal,
        (stop) => {
          limited = stop;
          return forever();
        },
        5,
      ),
    ).rejects.toThrow();
    expect(limited?.aborted).toBe(true);
  });

  it("keeps its own words when the request fails from the abort", async () => {
    const request = (stop: AbortSignal) =>
      new Promise<never>((_, reject) => {
        stop.addEventListener("abort", () => reject(new Error("socket")));
      });
    await expect(withDeadline(signal, request, 5)).rejects.toMatchObject({
      kind: "temporarilyDown",
    });
  });

  it("does no work when already aborted", async () => {
    const work = vi.fn(async () => 1);
    await expect(withDeadline(AbortSignal.abort(), work)).rejects.toMatchObject(
      { name: "AbortError" },
    );
    expect(work).not.toHaveBeenCalled();
  });
});

it("imports nothing from the database or the server", () => {
  const root = join(import.meta.dirname, "..");
  const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter(
    (name) => name.endsWith(".ts") && !name.includes("node_modules"),
  );
  expect(files.length).toBeGreaterThan(10);
  for (const name of files) {
    const imports = [
      ...readFileSync(join(root, name), "utf8").matchAll(
        /(?:from|import\()\s*"([^"]+)"/g,
      ),
    ].map((match) => match[1]!);
    for (const target of imports)
      expect(target, name).not.toMatch(
        /@budget-buddy\/(db|server|web)|(^|\/)(apps|db)\//,
      );
  }
});

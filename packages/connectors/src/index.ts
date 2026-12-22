export * from "./bank.ts";
export { household, type Options } from "./household.ts";
import { monthOf } from "@budget-buddy/domain";
import { household, purchase, type Options } from "./household.ts";
import {
  AccessToken,
  BankError,
  bounded,
  linkOptions,
  type Connector,
  type Failure,
  type Page,
  type Product,
  type Status,
} from "./bank.ts";

export type Scenario =
  | Failure
  | "emptyHistory"
  | "repeatedPage"
  | "cursorReplay"
  | "broken"
  | "duplicateAccounts"
  | "ambiguous";
export function mockBank(options: Options & { scenario?: Scenario }) {
  const { today, scenario } = options;
  const data = household(options);
  const secret = "mock-" + options.seed;
  const issue =
    scenario === "loginNeeded" || scenario === "broken"
      ? "loginNeeded"
      : scenario === "consentExpired"
        ? scenario
        : null;
  let problem: Failure | null = issue;
  let removed = false;
  let advanced = false;
  let early = scenario === "emptyHistory";
  let repeat = scenario === "repeatedPage";
  let mutation = scenario === "changedDuringPagination";
  let replay = scenario === "cursorReplay";
  const rows = data.rows;
  const order = rows.find((row) => row.id === "order")!;
  const modified = purchase(
    "order",
    today,
    "daily",
    order.merchant,
    129.99,
    "GENERAL_MERCHANDISE",
  );
  const posted = purchase(
    "meal",
    today,
    "daily",
    "Bistro",
    50,
    "FOOD_AND_DRINK",
    false,
    scenario === "ambiguous" ? undefined : "tip",
  );
  const additions = [
    posted,
    purchase("fare", today, "checking", "Bus fare", 3, "TRANSPORTATION"),
  ];
  if (scenario === "ambiguous")
    additions.push(
      purchase("other-meal", today, "daily", "Bistro", 42, "FOOD_AND_DRINK"),
    );
  const change: Record<string, number> = {
    daily: modified.amountCents - order.amountCents,
  };
  for (const row of additions)
    change[row.accountId] = (change[row.accountId] ?? 0) + row.amountCents;
  function call<T>(
    signal: AbortSignal,
    token: AccessToken | null,
    read: () => T,
    allowBroken = false,
  ) {
    return bounded(signal, async () => {
      if (token && (removed || token.reveal() !== secret))
        throw new BankError("refused");
      if (token && problem && !allowBroken) throw new BankError(problem);
      return structuredClone(read());
    });
  }
  function page(cursor: string | null): Page {
    const blank: Page = {
      added: [],
      modified: [],
      removed: [],
      nextCursor: cursor ?? "",
      hasMore: false,
      history: "HISTORICAL_UPDATE_COMPLETE",
    };
    if (early) {
      early = false;
      return { ...blank, history: "NOT_READY" };
    }
    if (cursor && mutation) {
      mutation = false;
      throw new BankError("changedDuringPagination");
    }
    if (
      scenario === "historyNotReady" ||
      scenario === "refused" ||
      scenario === "rateLimited" ||
      scenario === "temporarilyDown"
    )
      throw new BankError(scenario);
    if (cursor === "settled" && advanced) return blank;
    if (cursor === "changes" && advanced)
      return { ...blank, added: additions, nextCursor: "settled" };
    if (cursor === "base") {
      if (replay) {
        replay = false;
        return { ...blank, added: rows.slice(-1) };
      }
      if (!advanced) return blank;
      return {
        ...blank,
        modified: [modified],
        removed: ["tip", "hold"].map((id) => ({
          id,
          raw: { transaction_id: id },
        })),
        nextCursor: "changes",
        hasMore: true,
      };
    }
    const offset = Number(cursor);
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset >= rows.length ||
      offset % 500 ||
      (cursor && String(offset) !== cursor)
    )
      throw new BankError("refused");
    if (offset === 500 && repeat) {
      repeat = false;
      return page(null);
    }
    const end = offset + 500;
    return {
      ...blank,
      added: rows.slice(offset, end),
      nextCursor: end < rows.length ? String(end) : "base",
      hasMore: end < rows.length || advanced,
    };
  }
  const link = (mode: Product | "repair") => {
    linkOptions(mode);
    return { linkToken: "link-" + mode, expiresAt: today + "T23:59:59Z" };
  };
  const connector: Connector = {
    startLink: (product, signal) => call(signal, null, () => link(product)),
    startRepair: (token, signal) =>
      call(signal, token, () => link("repair"), true),
    exchange: (publicToken, signal) =>
      call(signal, null, () => {
        if (!publicToken.trim() || removed) throw new BankError("refused");
        return { itemId: "household" };
      }).then((result) => ({
        ...result,
        accessToken: new AccessToken(secret),
      })),
    sync: (token, cursor, signal) => call(signal, token, () => page(cursor)),
    accounts: (token, signal) =>
      call(signal, token, () => {
        const accounts = data.snapshot(advanced ? change : {});
        if (scenario === "duplicateAccounts") {
          const first = accounts[0];
          accounts.push({
            ...first,
            id: "duplicate",
            raw: { ...first.raw, account_id: "duplicate" },
          });
        }
        return accounts;
      }),
    holdings: (token, signal) =>
      call(signal, token, () => ({
        holdings: data.holdings,
        securities: data.securities,
      })),
    investments: (token, start, end, signal) =>
      call(signal, token, () => {
        monthOf(start);
        monthOf(end);
        if (start > end) throw new BankError("refused");
        return {
          transactions: data.activities.filter(
            (t) => t.date >= start && t.date <= end,
          ),
          securities: data.securities,
        };
      }),
    status: async (token, signal): Promise<Status> => {
      const expiration =
        (problem === "consentExpired"
          ? today.slice(0, 4)
          : Number(today.slice(0, 4)) + 1) + "-01-01T00:00:00Z";
      const raw = await call(
        signal,
        token,
        () => ({
          institution_id: "community",
          consent_expiration_time: expiration,
          error: problem,
        }),
        true,
      );
      return {
        raw,
        institutionId: raw.institution_id,
        consentExpiresAt: raw.consent_expiration_time,
        error: raw.error ? new BankError(raw.error) : null,
      };
    },
    remove: (token, signal) =>
      call(
        signal,
        token,
        () => {
          removed = true;
        },
        true,
      ),
  };
  return {
    connector,
    advance() {
      advanced = true;
    },
    completeRepair() {
      problem = null;
    },
  };
}

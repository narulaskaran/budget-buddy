// The mock connector. It holds one connection to the demo household and can be
// asked, by name, to misbehave.
import type { Connector, LinkSuccess } from "../bank.ts";
import { addDays } from "../calendar.ts";
import {
  toAccount,
  toHolding,
  toInvestmentTransaction,
  toSecurity,
} from "../convert.ts";
import { DEFAULT_TIMEOUT_MS, withDeadline } from "../deadline.ts";
import { BankError, FAILURE_KINDS, type FailureKind } from "../errors.ts";
import { HISTORY_DAYS, linkOptions, type Product } from "../link.ts";
import { AccessToken } from "../token.ts";
import { accounts, institution, type AccountKey } from "./accounts.ts";
import { Faults, type CallKind } from "./faults.ts";
import { postedHistory, type Entry } from "./ledger.ts";
import { changePages, historyPages, pager } from "./pages.ts";
import { portfolio, securities } from "./portfolio.ts";
import { accountId, accountRecords } from "./records.ts";
import { padHistory } from "./stress.ts";
import { timeline } from "./timeline.ts";

const BEHAVIOURS = [
  "emptyHistory",
  "repeatedPages",
  "cursorReplay",
  "brokenConnection",
  "duplicateAccounts",
  "consentExpiring",
  "noResponse",
  "unlinkedPending",
  "ambiguousPending",
  "missingBalance",
  "closedAccount",
] as const;

/** Every awkward case a test can ask for. */
export const MOCK_CASES = [...FAILURE_KINDS, ...BEHAVIOURS];
export type MockCase = FailureKind | (typeof BEHAVIOURS)[number];

export interface MockOptions {
  /** `YYYY-MM-DD`. The mock never reads the clock. */
  today: string;
  seed: number;
  /** Total transactions, for speed tests. */
  size?: number;
  scenario?: MockCase;
  /** The time limit of each call. */
  timeoutMs?: number;
}

export interface MockBank {
  connector: Connector;
  /** What the user does in Link: the bank they picked and its accounts. */
  completeLink(): LinkSuccess;
  /** A later sync will find the next step of the timeline. */
  advance(): void;
  /** The user finishes update mode. */
  completeRepair(): void;
  /** Calls fail this way until repaired or recovered. */
  fail(kind: FailureKind): void;
  /** A passing fault (not a login or consent one) is over. */
  recover(): void;
  /** What each account held before the first transaction. */
  opening: {
    balanceCents: Record<string, number>;
    brokerage: { cashCents: number; shares: Record<string, number> };
  };
}

export function mockBank(options: MockOptions): MockBank {
  const { today, seed, scenario, size } = options;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isSafeInteger(seed)) throw new Error(`Invalid seed: ${seed}`);
  if (scenario !== undefined && !MOCK_CASES.includes(scenario))
    throw new Error(`Unknown mock case: ${scenario}`);
  const start = addDays(today, -HISTORY_DAYS);

  const suffix = scenario === "duplicateAccounts" ? "-2" : "";
  const itemId = `item-mock-${seed}${suffix}`;
  const publicToken = `public-mock-${seed}${suffix}`;
  const secret = `access-mock-${seed}${suffix}`;

  const { current, steps } = timeline(
    today,
    scenario === "unlinkedPending"
      ? "unlinked"
      : scenario === "ambiguousPending"
        ? "ambiguous"
        : "linked",
  );
  let history = [...postedHistory(seed, start, today), ...current];
  if (size !== undefined) history = padHistory(history, size, start, today);
  const firstPages = historyPages(history);
  const invested = portfolio(
    seed,
    start,
    today,
    accountId("brokerage", suffix),
  );

  const faults = new Faults(
    FAILURE_KINDS.find((kind) => kind === scenario) ?? null,
  );
  const page = pager(
    {
      name: `mock:${seed}:${today}`,
      suffix,
      emptyHistory: scenario === "emptyHistory",
      repeatPages: scenario === "repeatedPages",
      replayCursor: scenario === "cursorReplay",
    },
    faults,
  );
  let step = 0;
  let consentDays = scenario === "consentExpiring" ? 10 : 335;
  let removed = false;
  let breaks = scenario === "brokenConnection";

  function call<T>(
    signal: AbortSignal,
    token: AccessToken | null,
    kind: CallKind,
    read: () => T,
  ): Promise<T> {
    return withDeadline(
      signal,
      async () => {
        if (scenario === "noResponse") await new Promise<never>(() => {});
        if (token !== null && (removed || token.reveal() !== secret))
          throw new BankError("refused");
        faults.check(kind);
        return read();
      },
      timeoutMs,
    );
  }

  /** Every row as the bank holds it now. */
  function rowsNow(): Entry[] {
    const rows = new Map(history.map((row) => [row.id, row]));
    for (const change of steps.slice(0, step)) {
      for (const row of change.removed) rows.delete(row.id);
      for (const row of [...change.modified, ...change.added])
        rows.set(row.id, row);
    }
    return [...rows.values()];
  }

  /** Both cases fall on the travel wallet. */
  function accountList() {
    const wallet = accountId("wallet", suffix);
    const cash = invested.holdings.at(-1)!.institution_value!;
    const records = accountRecords(rowsNow(), suffix, {
      balanceCents: invested.balanceCents,
      cashCents: Math.round(cash * 100),
    });
    if (scenario === "missingBalance") {
      const { balances } = records.find(
        (x) => x.record.account_id === wallet,
      )!.record;
      balances.current = null;
      balances.available = null;
    }
    return records
      .filter(
        ({ record }) =>
          scenario !== "closedAccount" ||
          step === 0 ||
          record.account_id !== wallet,
      )
      .map(({ record, kind }) => toAccount(record, kind, today));
  }

  const log = () => [
    ...firstPages,
    ...steps.slice(0, step).flatMap(changePages),
  ];

  const link = (mode: Product | "repair") => {
    linkOptions(mode);
    return {
      linkToken: `link-mock-${mode}`,
      expiresAt: `${addDays(today, 1)}T00:00:00Z`,
    };
  };

  const connector: Connector = {
    startLink: (product, signal) =>
      call(signal, null, "item", () => link(product)),
    startRepair: (token, signal) =>
      call(signal, token, "item", () => link("repair")),
    exchange: (given, signal) =>
      call(signal, null, "item", () => {
        if (removed || given !== publicToken) throw new BankError("refused");
        return { itemId, accessToken: new AccessToken(secret) };
      }),
    syncPage: (token, cursor, signal) =>
      call(signal, token, "sync", () => page(cursor, log())),
    accounts: (token, signal) => call(signal, token, "data", accountList),
    holdings: (token, signal) =>
      call(signal, token, "data", () => ({
        holdings: invested.holdings.map(toHolding),
        securities: securities.map(toSecurity),
      })),
    investmentHistory: (token, date, signal) =>
      call(signal, token, "history", () => {
        let from: string;
        try {
          from = addDays(date, -HISTORY_DAYS);
        } catch {
          throw new BankError("refused");
        }
        return {
          transactions: invested.transactions
            .filter((row) => row.date >= from && row.date <= date)
            .map(toInvestmentTransaction),
          securities: securities.map(toSecurity),
        };
      }),
    status: (token, signal) =>
      call(signal, token, "item", () => {
        const expiry = addDays(
          today,
          faults.current === "consentExpired" ? -1 : consentDays,
        );
        const error = faults.needsLogin()
          ? new BankError(faults.current!)
          : null;
        const raw = {
          item_id: itemId,
          institution_id: institution.id,
          institution_name: institution.name,
          consent_expiration_time: `${expiry}T00:00:00Z`,
          error: error && { error_code: "ITEM_LOGIN_REQUIRED" },
        };
        return {
          institutionId: institution.id,
          institutionName: institution.name,
          consentExpiresAt: raw.consent_expiration_time,
          lastUpdatedAt: `${today}T00:00:00Z`,
          error,
          raw,
        };
      }),
    remove: (token, signal) =>
      call(signal, token, "item", () => {
        removed = true;
      }),
  };

  return {
    connector,
    completeLink: () => ({
      publicToken,
      institutionId: institution.id,
      institutionName: institution.name,
      accounts: (Object.keys(accounts) as AccountKey[]).map((key) => ({
        providerAccountId: accountId(key, suffix),
        name: accounts[key].name,
        mask: accounts[key].mask,
        kind: accounts[key].kind,
      })),
    }),
    advance() {
      step = Math.min(step + 1, steps.length);
      if (breaks) {
        breaks = false;
        faults.current = "loginNeeded";
      }
    },
    completeRepair() {
      faults.repair();
      consentDays = 335;
    },
    fail(kind) {
      faults.current = kind;
    },
    recover() {
      faults.recover();
    },
    opening: {
      balanceCents: Object.fromEntries(
        (Object.keys(accounts) as AccountKey[])
          .filter((key) => key !== "brokerage")
          .map((key) => [accountId(key, suffix), accounts[key].openingCents]),
      ),
      brokerage: invested.opening,
    },
  };
}

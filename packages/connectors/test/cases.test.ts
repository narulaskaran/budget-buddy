import { describe, expect, it } from "vitest";
import { matchPending } from "@budget-buddy/domain";
import {
  AccessToken,
  FAILURE_KINDS,
  mockBank,
  MOCK_CASES,
  type BankTransaction,
  type MockCase,
} from "../src/index.ts";
import { added, apply, open, pull, signal, TODAY } from "./helpers.ts";

const failure = (kind: string) => ({ name: "BankError", kind });

describe("failures by name", () => {
  it("has a case for every failure kind", () => {
    for (const kind of FAILURE_KINDS) expect(MOCK_CASES).toContain(kind);
  });

  it.each(["rateLimited", "temporarilyDown", "refused"] as const)(
    "%s fails every call until recovered",
    async (scenario) => {
      const bank = mockBank({ today: TODAY, seed: 7, scenario });
      const { connector } = bank;
      const { publicToken } = bank.completeLink();
      await expect(connector.startLink("bank", signal)).rejects.toMatchObject(
        failure(scenario),
      );
      await expect(
        connector.exchange(publicToken, signal),
      ).rejects.toMatchObject({
        ...failure(scenario),
        retryAfterMs: scenario === "rateLimited" ? 60_000 : null,
      });
      bank.completeRepair(); // repairing a login is not recovering
      await expect(connector.startLink("bank", signal)).rejects.toThrow();
      bank.recover();
      await expect(
        connector.exchange(publicToken, signal),
      ).resolves.toBeTruthy();
    },
  );

  it.each(["loginNeeded", "consentExpired"] as const)(
    "%s stops the data until repaired, and status says why",
    async (scenario) => {
      const { bank, connector, token } = await open({ scenario });
      for (const call of [
        () => connector.syncPage(token, null, signal),
        () => connector.accounts(token, signal),
        () => connector.holdings(token, signal),
        () => connector.investmentHistory(token, TODAY, signal),
      ])
        await expect(call()).rejects.toMatchObject(failure(scenario));
      const broken = await connector.status(token, signal);
      expect(broken.error?.kind).toBe(scenario);
      expect(broken.consentExpiresAt).toBe(
        scenario === "consentExpired"
          ? "2026-12-21T00:00:00Z"
          : "2027-11-22T00:00:00Z",
      );
      await connector.startRepair(token, signal);
      bank.recover(); // only the user's repair ends it
      await expect(connector.accounts(token, signal)).rejects.toThrow();
      bank.completeRepair();
      const status = await connector.status(token, signal);
      expect(status.error).toBeNull();
      expect(status.consentExpiresAt).toBe("2027-11-22T00:00:00Z");
      await expect(connector.accounts(token, signal)).resolves.toBeTruthy();
    },
  );

  it("history not ready fails the history calls only", async () => {
    const { bank, connector, token } = await open({
      scenario: "historyNotReady",
    });
    await expect(connector.syncPage(token, null, signal)).rejects.toMatchObject(
      failure("historyNotReady"),
    );
    await expect(
      connector.investmentHistory(token, TODAY, signal),
    ).rejects.toMatchObject(failure("historyNotReady"));
    await expect(connector.accounts(token, signal)).resolves.toBeTruthy();
    bank.recover();
    expect((await pull(connector, token)).pages.length).toBeGreaterThan(1);
  });

  it("changes during pagination once, then reads from the start", async () => {
    const { connector, token } = await open({
      scenario: "changedDuringPagination",
    });
    const first = await connector.syncPage(token, null, signal);
    expect(first.hasMore).toBe(true);
    await expect(
      connector.syncPage(token, first.nextCursor, signal),
    ).rejects.toMatchObject(failure("changedDuringPagination"));
    const again = await pull(connector, token);
    const whole = await open();
    expect(added(again.pages)).toEqual(
      added((await pull(whole.connector, whole.token)).pages),
    );
  });

  it("can fail a later call by request", async () => {
    const { bank, connector, token } = await open();
    const { cursor } = await pull(connector, token);
    bank.fail("temporarilyDown");
    await expect(
      connector.syncPage(token, cursor, signal),
    ).rejects.toMatchObject(failure("temporarilyDown"));
  });
});

describe("awkward behaviour by name", () => {
  it("answers empty while history is not ready, then in two stages", async () => {
    const { connector, token } = await open({ scenario: "emptyHistory" });
    const nothing = await connector.syncPage(token, null, signal);
    expect(nothing).toMatchObject({
      added: [],
      nextCursor: "",
      hasMore: false,
      history: "notReady",
    });
    const recent = await pull(connector, token, nothing.nextCursor);
    expect(recent.pages.map((p) => p.history)).toEqual(["initialComplete"]);
    const rest = await pull(connector, token, recent.cursor);
    expect(rest.pages.at(-1)!.history).toBe("historicalComplete");
    const whole = await open();
    const all = added((await pull(whole.connector, whole.token)).pages);
    expect(added([...recent.pages, ...rest.pages])).toEqual(all);
    // The newest rows come first.
    expect(recent.pages[0]!.added.at(-1)!.date).toBe(TODAY);
  });

  it("repeats pages without inventing or losing rows", async () => {
    const whole = await open();
    const plain = (await pull(whole.connector, whole.token)).pages;
    const { connector, token } = await open({ scenario: "repeatedPages" });
    const { pages } = await pull(connector, token);
    expect(pages).toHaveLength(plain.length);
    // Each page after the first brings the one before it again.
    for (let i = 1; i < pages.length; i++)
      expect(pages[i]!.added).toEqual([
        ...plain[i - 1]!.added,
        ...plain[i]!.added,
      ]);
    expect(apply(new Map(), pages)).toEqual(apply(new Map(), plain));
  });

  it("replays the last page once for a saved cursor", async () => {
    const { connector, token } = await open({ scenario: "cursorReplay" });
    const { pages, cursor } = await pull(connector, token);
    const replay = await connector.syncPage(token, cursor, signal);
    expect(replay.added).toEqual(pages.at(-1)!.added);
    expect(replay.added.length).toBeGreaterThan(0);
    expect(replay.nextCursor).toBe(cursor);
    expect((await connector.syncPage(token, cursor, signal)).added).toEqual([]);
  });

  it("gives the same page for the same cursor", async () => {
    const { connector, token } = await open();
    const first = await connector.syncPage(token, null, signal);
    expect(await connector.syncPage(token, null, signal)).toEqual(first);
    expect(await connector.syncPage(token, "", signal)).toEqual(first);
  });

  it("breaks after a good sync and catches up once repaired", async () => {
    const { bank, connector, token } = await open({
      scenario: "brokenConnection",
    });
    const { cursor } = await pull(connector, token);
    bank.advance();
    await expect(
      connector.syncPage(token, cursor, signal),
    ).rejects.toMatchObject(failure("loginNeeded"));
    bank.completeRepair();
    const after = await pull(connector, token, cursor);
    expect(added(after.pages).length).toBeGreaterThan(0);
    bank.advance(); // it breaks only once
    await expect(
      connector.syncPage(token, after.cursor, signal),
    ).resolves.toBeTruthy();
  });

  it("offers a second link of the same accounts at the same bank", async () => {
    const one = await open();
    const two = await open({ scenario: "duplicateAccounts" });
    const [first, second] = [one, two].map((x) => x.bank.completeLink());
    expect(second!.institutionId).toBe(first!.institutionId);
    const shown = (link: typeof first) =>
      link!.accounts.map((a) => [a.name, a.mask, a.kind]);
    expect(shown(second)).toEqual(shown(first));
    expect(two.itemId).not.toBe(one.itemId);
    const accounts = await two.connector.accounts(two.token, signal);
    expect(accounts.map((a) => a.providerAccountId)).toEqual(
      second!.accounts.map((a) => a.providerAccountId),
    );
    const known = new Set(first!.accounts.map((a) => a.providerAccountId));
    for (const a of second!.accounts)
      expect(known.has(a.providerAccountId)).toBe(false);
    const rows = added((await pull(one.connector, one.token)).pages);
    const ids = new Set(rows.map((r) => r.providerId));
    for (const row of added((await pull(two.connector, two.token)).pages))
      expect(ids.has(row.providerId)).toBe(false);
  });

  it("shows consent about to expire, and renews it on repair", async () => {
    const { bank, connector, token } = await open({
      scenario: "consentExpiring",
    });
    const before = await connector.status(token, signal);
    expect(before.consentExpiresAt).toBe("2027-01-01T00:00:00Z");
    expect(before.error).toBeNull();
    bank.completeRepair();
    expect((await connector.status(token, signal)).consentExpiresAt).toBe(
      "2027-11-22T00:00:00Z",
    );
  });

  it("can leave a balance unknown", async () => {
    const { connector, token } = await open({ scenario: "missingBalance" });
    const accounts = await connector.accounts(token, signal);
    const unknown = accounts.filter((a) => a.balanceCents === null);
    expect(unknown.map((a) => [a.providerAccountId, a.availableCents])).toEqual(
      [["acc-wallet", null]],
    );
  });

  it("can stop returning an account, keeping its rows", async () => {
    const { bank, connector, token } = await open({
      scenario: "closedAccount",
    });
    const ids = async () =>
      (await connector.accounts(token, signal)).map((a) => a.providerAccountId);
    expect(await ids()).toContain("acc-wallet");
    bank.advance();
    expect(await ids()).not.toContain("acc-wallet");
    expect(await ids()).toHaveLength(6);
    const rows = added((await pull(connector, token)).pages);
    expect(rows.some((r) => r.providerAccountId === "acc-wallet")).toBe(true);
  });

  it("never answers, so each call meets its time limit", async () => {
    const bank = mockBank({
      today: TODAY,
      seed: 7,
      scenario: "noResponse",
      timeoutMs: 5,
    });
    const { connector } = bank;
    const token = new AccessToken("access-mock-7");
    for (const call of [
      () => connector.startLink("bank", signal),
      () => connector.startRepair(token, signal),
      () => connector.exchange(bank.completeLink().publicToken, signal),
      () => connector.syncPage(token, null, signal),
      () => connector.accounts(token, signal),
      () => connector.holdings(token, signal),
      () => connector.investmentHistory(token, TODAY, signal),
      () => connector.status(token, signal),
      () => connector.remove(token, signal),
    ])
      await expect(call()).rejects.toMatchObject(failure("temporarilyDown"));
    const caller = new AbortController();
    const slow = mockBank({ today: TODAY, seed: 7, scenario: "noResponse" });
    const waiting = slow.connector.accounts(token, caller.signal);
    caller.abort();
    await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("pending rows", () => {
  async function play(scenario?: MockCase) {
    const { bank, connector, token } = await open({ scenario });
    const first = await pull(connector, token);
    const pending = added(first.pages).filter((row) => row.pending);
    bank.advance();
    const next = await pull(connector, token, first.cursor);
    const posted = added(next.pages);
    const gone = next.pages.flatMap((p) => p.removed.map((r) => r.providerId));
    const plain = (row: BankTransaction) => ({
      id: row.providerId,
      accountId: row.providerAccountId,
      date: row.date,
      amountCents: row.amountCents,
      merchant: row.merchant,
      pending: row.pending,
      categoryId: null,
      ...(row.pendingProviderId
        ? { pendingTransactionId: row.pendingProviderId }
        : {}),
    });
    const matches = matchPending(
      pending.filter((row) => gone.includes(row.providerId)).map(plain),
      posted.map(plain),
    );
    return { bank, connector, token, first, next, pending, posted, matches };
  }
  const id = (name: string) => `tx-${TODAY}-${name}`;

  it("post under a new ID with the tip, and holds expire", async () => {
    const { next, pending, matches } = await play();
    expect(pending.map((r) => [r.providerId, r.amountCents])).toEqual(
      expect.arrayContaining([
        [id("meal-pending"), -4200],
        [id("fuel-hold"), -10000],
        [id("coffee-pending"), -640],
      ]),
    );
    expect(matches.carry).toEqual([
      {
        pendingId: id("meal-pending"),
        postedId: id("meal-posted"),
        via: "link",
      },
    ]);
    expect(matches.unmatched).toEqual([id("fuel-hold")]);
    // The removal is a page before the row that replaces it.
    expect(next.pages).toHaveLength(2);
    expect(next.pages[0]!.hasMore).toBe(true);
    expect(next.pages[0]!.removed.map((r) => r.providerId)).toContain(
      id("meal-pending"),
    );
    expect(next.pages[1]!.added.map((r) => r.providerId)).toContain(
      id("meal-posted"),
    );
    expect(next.pages[0]!.modified).toMatchObject([
      { providerId: id("online-order"), amountCents: -12999 },
    ]);
  });

  it("then changes and removes posted rows", async () => {
    const { bank, connector, token, next } = await play();
    bank.advance();
    const later = await pull(connector, token, next.cursor);
    expect(
      later.pages.flatMap((p) => p.removed.map((r) => r.providerId)),
    ).toEqual([id("coffee-pending"), id("bakery-again")]);
    expect(later.pages[0]!.modified).toMatchObject([
      {
        providerId: id("meal-posted"),
        merchant: "Neighborhood Bistro Downtown",
      },
    ]);
    expect(added(later.pages).map((r) => r.providerId)).toEqual([
      id("coffee-posted"),
      id("dinner-pending"),
    ]);
    bank.advance(); // nothing more happens
    expect(added((await pull(connector, token, later.cursor)).pages)).toEqual(
      [],
    );
  });

  it("can post without saying what it replaces", async () => {
    const { matches } = await play("unlinkedPending");
    expect(matches.carry).toEqual([
      {
        pendingId: id("meal-pending"),
        postedId: id("meal-posted"),
        via: "match",
      },
    ]);
  });

  it("can leave two rows that might be the one", async () => {
    const { matches } = await play("ambiguousPending");
    expect(matches.ask).toEqual([
      {
        pendingId: id("meal-pending"),
        candidateIds: [id("meal-other"), id("meal-posted")],
      },
    ]);
    expect(matches.carry).toEqual([]);
  });
});

it("keeps investment history to the 730 days before the date asked", async () => {
  const { connector, token } = await open();
  const all = await connector.investmentHistory(token, TODAY, signal);
  const later = await connector.investmentHistory(token, "2027-12-22", signal);
  expect(later.transactions.length).toBeGreaterThan(0);
  expect(later.transactions.length).toBeLessThan(all.transactions.length);
  for (const row of later.transactions)
    expect(row.date >= "2025-12-22").toBe(true);
  const earlier = await connector.investmentHistory(
    token,
    "2025-12-22",
    signal,
  );
  for (const row of earlier.transactions)
    expect(row.date <= "2025-12-22").toBe(true);
});

describe("bad input", () => {
  it.each(["2026-02-30", "2026-13-01", "yesterday", ""])(
    "rejects today = %j",
    (today) => {
      expect(() => mockBank({ today, seed: 1 })).toThrow("Not a");
    },
  );

  it("rejects a bad seed, size or case", () => {
    const today = TODAY;
    for (const seed of [1.5, Number.NaN, 2 ** 60])
      expect(() => mockBank({ today, seed })).toThrow("Invalid seed");
    for (const size of [10, 5000.5, -1])
      expect(() => mockBank({ today, seed: 1, size })).toThrow("Size must be");
    expect(() =>
      mockBank({ today, seed: 1, scenario: "nope" as MockCase }),
    ).toThrow("Unknown mock case");
  });

  it("refuses cursors it did not give out, and bad dates", async () => {
    const { connector, token } = await open();
    const other = await open({ seed: 8 });
    const foreign = await other.connector.syncPage(other.token, null, signal);
    const { cursor } = await pull(connector, token);
    for (const bad of [
      "nonsense",
      "0",
      foreign.nextCursor,
      `${cursor}0`,
      cursor.replace(TODAY, "2026-12-21"),
      cursor.replace(/\d+$/, "-1"),
      cursor.replace(/\d+$/, "99"),
      cursor.replace(/\d+$/, "1.5"),
      cursor.replace(/\d+$/, "01"),
    ])
      await expect(
        connector.syncPage(token, bad, signal),
        bad,
      ).rejects.toMatchObject(failure("refused"));
    await expect(
      connector.investmentHistory(token, "2026-02-30", signal),
    ).rejects.toMatchObject(failure("refused"));
  });
});

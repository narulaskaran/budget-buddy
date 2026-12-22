import { inspect } from "node:util";
import { it, expect } from "vitest";
import { matchPending } from "@budget-buddy/domain";
import { connectorContract } from "./contract.ts";
import {
  AccessToken,
  BankError,
  bounded,
  linkOptions,
  mockBank,
  type Scenario,
} from "./src/index.ts";
const options = { seed: 42, today: "2024-12-31" };
const s = new AbortController().signal;
connectorContract(async () => ({
  bank: mockBank(options).connector,
  publicToken: "public",
  start: "2023-01-01",
  end: options.today,
}));
async function setup(scenario?: Scenario) {
  const mock = mockBank({ ...options, scenario });
  const bank = mock.connector;
  const { accessToken: t } = await bank.exchange("public", s);
  return {
    ...mock,
    bank,
    t,
    sync: (cursor: string | null = null) => bank.sync(t, cursor, s),
  };
}
it("fixes history and product selection", () => {
  expect(linkOptions("bank")).toEqual({
    transactions: { days_requested: 730 },
    products: ["transactions"],
    optional_products: ["investments", "liabilities"],
  });
  expect(linkOptions("investment")).toEqual({
    transactions: { days_requested: 730 },
    products: ["investments"],
    optional_products: ["transactions", "liabilities"],
  });
  expect(linkOptions("repair")).toEqual({
    transactions: { days_requested: 730 },
    update: { account_selection_enabled: true },
  });
});
it("redacts tokens", () => {
  const t = new AccessToken("private");
  expect(inspect(t)).toBe("[hidden]");
  expect(new Error(String(t)).message).toBe("[hidden]");
  expect(JSON.stringify(t)).toBe('"[hidden]"');
  expect(t.reveal()).toBe("private");
});
it("bounds a hung call and propagates cancellation", async () => {
  const c = new AbortController();
  const wait = () => new Promise<never>(() => {});
  const result = bounded(c.signal, wait);
  c.abort();
  await expect(result).rejects.toMatchObject({ name: "AbortError" });
  await expect(bounded(s, wait, 5)).rejects.toMatchObject({
    kind: "temporarilyDown",
  });
});
it.each([
  "loginNeeded",
  "consentExpired",
  "rateLimited",
  "historyNotReady",
  "temporarilyDown",
  "refused",
  "changedDuringPagination",
] as const)("reports %s", async (kind) => {
  const { sync } = await setup(kind);
  const cursor =
    kind === "changedDuringPagination" ? (await sync()).nextCursor : null;
  await expect(sync(cursor)).rejects.toMatchObject({
    kind,
    retryAfterMs: kind === "rateLimited" ? 60000 : null,
    message: expect.stringMatching(/\w+ \w+/),
  });
  if (cursor) expect(await sync()).toEqual(await sync());
  expect(() => new BankError("rateLimited", 0)).toThrow();
});
it("repairs the same item only after success", async () => {
  const { bank, t, completeRepair, sync } = await setup("broken");
  expect((await bank.status(t, s)).error?.kind).toBe("loginNeeded");
  await bank.startRepair(t, s);
  await expect(sync()).rejects.toThrow();
  completeRepair();
  expect((await bank.status(t, s)).error).toBeNull();
  expect((await sync()).added.length).toBeGreaterThan(0);
});
it("duplicates names and masks with distinct ids", async () => {
  const { bank, t } = await setup("duplicateAccounts");
  const a = await bank.accounts(t, s);
  expect(a.at(-1)).toMatchObject({
    name: a[0].name,
    mask: a[0].mask,
    id: expect.not.stringMatching(/^checking$/),
  });
});
it("plays empty history, repeated page and replay", async () => {
  const early = await setup("emptyHistory");
  expect(await early.sync()).toMatchObject({ history: "NOT_READY", added: [] });
  expect((await early.sync("")).added.length).toBeGreaterThan(0);
  const repeated = await setup("repeatedPage");
  const first = await repeated.sync();
  expect(await repeated.sync(first.nextCursor)).toEqual(first);
  expect((await repeated.sync(first.nextCursor)).nextCursor).not.toBe(
    first.nextCursor,
  );
  const replay = await setup("cursorReplay");
  expect((await replay.sync("base")).added[0].id).toBe("order");
  expect((await replay.sync("base")).added).toEqual([]);
});
it.each([undefined, "ambiguous"] as const)(
  "settles across pages %s",
  async (scenario) => {
    const { bank, t, sync, advance } = await setup(scenario);
    const before = await bank.accounts(t, s);
    let p = await sync();
    while (p.hasMore) p = await sync(p.nextCursor);
    const pending = p.added.filter((r) => r.pending);
    expect((await sync(p.nextCursor)).added).toEqual([]);
    advance();
    const changes = await sync(p.nextCursor);
    expect(changes.hasMore).toBe(true);
    expect(changes.removed.map((r) => r.id)).toEqual(["tip", "hold"]);
    expect(changes.modified[0]).toMatchObject({
      id: "order",
      amountCents: -12999,
    });
    const next = await sync(changes.nextCursor);
    expect(next.hasMore).toBe(false);
    expect(next.added[0]).toMatchObject({ id: "meal", amountCents: -5000 });
    const matches = matchPending(pending, next.added);
    expect(matches.unmatched).toEqual(["hold"]);
    if (scenario) expect(matches.ask[0].pendingId).toBe("tip");
    else
      expect(matches.carry).toEqual([
        { pendingId: "tip", postedId: "meal", via: "link" },
      ]);
    const after = await bank.accounts(t, s);
    expect(after[2].balanceCents! - before[2].balanceCents!).toBe(
      scenario ? -10200 : -6000,
    );
    expect(after[0].balanceCents! - before[0].balanceCents!).toBe(-300);
    expect(await sync(p.nextCursor)).toEqual(changes);
    expect((await sync(next.nextCursor)).added).toEqual([]);
  },
);
it("rejects invalid requests", async () => {
  const { bank, t, sync } = await setup();
  await expect(sync("bad")).rejects.toThrow();
  await expect(bank.accounts(new AccessToken("wrong"), s)).rejects.toThrow();
  await expect(
    bank.investments(t, "2024-02-30", options.today, s),
  ).rejects.toThrow();
  await expect(
    bank.investments(t, options.today, "2024-01-01", s),
  ).rejects.toThrow();
});

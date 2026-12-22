import { it, expect } from "vitest";
import { monthOf } from "@budget-buddy/domain";
import type { Connector } from "./src/bank.ts";

// Supply an isolated disposable fixture with both products and ready history.
// For recorded Plaid responses, publicToken stands in for Link's success event.
export function connectorContract(
  create: () => Promise<{
    bank: Connector;
    publicToken: string;
    start: string;
    end: string;
  }>,
) {
  it("links, reads a complete bank and investment snapshot, repairs and removes", async () => {
    const { bank, publicToken, start, end } = await create();
    const s = new AbortController().signal;
    for (const product of ["bank", "investment"] as const)
      expect((await bank.startLink(product, s)).linkToken).toBeTruthy();
    const { itemId, accessToken: t } = await bank.exchange(publicToken, s);
    expect(itemId).toBeTruthy();
    const accounts = await bank.accounts(t, s);
    const ids = new Set(accounts.map((a) => a.id));
    expect(ids.size).toBe(accounts.length);
    expect(ids.size).toBeGreaterThan(0);
    for (const a of accounts)
      if (a.balanceCents !== null)
        expect(Number.isSafeInteger(a.balanceCents)).toBe(true);
    const status = await bank.status(t, s);
    expect(status.error).toBeNull();
    const portfolio = await bank.holdings(t, s);
    for (const h of portfolio.holdings) {
      expect(ids.has(h.accountId)).toBe(true);
      expect(portfolio.securities.some((x) => x.id === h.securityId)).toBe(
        true,
      );
    }
    const trades = await bank.investments(t, start, end, s);
    for (const r of trades.transactions) {
      expect(ids.has(r.accountId)).toBe(true);
      expect(Number.isSafeInteger(r.amountCents)).toBe(true);
      expect(r.date >= start && r.date <= end).toBe(true);
      if (r.securityId)
        expect(trades.securities.some((x) => x.id === r.securityId)).toBe(true);
    }
    let cursor: string | null = null;
    const seen = new Set<string>();
    const transactions = new Set<string>();
    for (;;) {
      const page = await bank.sync(t, cursor, s);
      expect(
        JSON.stringify([page, accounts, portfolio, trades, status]),
      ).not.toContain(t.reveal());
      for (const row of page.added) {
        expect(transactions.has(row.id)).toBe(false);
        transactions.add(row.id);
        expect(ids.has(row.accountId)).toBe(true);
        expect(Number.isSafeInteger(row.amountCents)).toBe(true);
        expect(monthOf(row.date)).toBe(row.date.slice(0, 7));
        expect(row.raw).toBeTruthy();
      }
      expect(seen.has(page.nextCursor)).toBe(false);
      seen.add(page.nextCursor);
      cursor = page.nextCursor;
      if (!page.hasMore) {
        expect(page.history).toBe("HISTORICAL_UPDATE_COMPLETE");
        break;
      }
    }
    expect(transactions.size).toBeGreaterThan(0);
    expect((await bank.startRepair(t, s)).linkToken).toBeTruthy();
    const aborted = AbortSignal.abort();
    for (const call of [
      () => bank.startLink("bank", aborted),
      () => bank.startRepair(t, aborted),
      () => bank.exchange(publicToken, aborted),
      () => bank.sync(t, null, aborted),
      () => bank.accounts(t, aborted),
      () => bank.holdings(t, aborted),
      () => bank.investments(t, start, end, aborted),
      () => bank.status(t, aborted),
      () => bank.remove(t, aborted),
    ])
      await expect(call()).rejects.toMatchObject({ name: "AbortError" });
    await bank.remove(t, s);
    await expect(bank.accounts(t, s)).rejects.toThrow();
  });
}

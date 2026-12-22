// What any connector must do. The mock runs it now; the Plaid connector will
// run it over recorded responses.
import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { daysBetween } from "@budget-buddy/domain";
import type { BankTransaction, Connector } from "./src/bank.ts";
import { BankError } from "./src/errors.ts";
import { HISTORY_DAYS } from "./src/link.ts";
import { AccessToken } from "./src/token.ts";

export interface ContractFixture {
  /** A fresh connection with both products and its history ready. */
  connector: Connector;
  /** Stands in for what Link's success event would hand over. */
  publicToken: string;
  today: string;
}

const signal = new AbortController().signal;

const cents = (value: number | null): void => {
  if (value !== null) expect(Number.isSafeInteger(value)).toBe(true);
};

/** Throws unless the text is a real calendar date. */
const date = (value: string): void => {
  expect(daysBetween(value, value)).toBe(0);
};

const refused = (kind = "refused") => ({ name: "BankError", kind });

export function connectorContract(
  create: () => Promise<ContractFixture>,
): void {
  async function linked() {
    const fixture = await create();
    const exchange = await fixture.connector.exchange(
      fixture.publicToken,
      signal,
    );
    return { ...fixture, ...exchange, token: exchange.accessToken };
  }

  async function allPages(connector: Connector, token: AccessToken) {
    const added: BankTransaction[] = [];
    const cursors = new Set<string>();
    let cursor: string | null = null;
    for (;;) {
      const page = await connector.syncPage(token, cursor, signal);
      added.push(...page.added);
      expect(cursors.has(page.nextCursor)).toBe(false);
      cursors.add(page.nextCursor);
      cursor = page.nextCursor;
      if (!page.hasMore) return { added, cursor, history: page.history };
    }
  }

  describe("connector contract", () => {
    it("starts both kinds of link and exchanges for a hidden token", async () => {
      const { connector, publicToken } = await create();
      for (const product of ["bank", "investment"] as const) {
        const link = await connector.startLink(product, signal);
        expect(link.linkToken).toBeTruthy();
        expect(Number.isNaN(Date.parse(link.expiresAt))).toBe(false);
      }
      const { itemId, accessToken } = await connector.exchange(
        publicToken,
        signal,
      );
      expect(itemId).toBeTruthy();
      expect(accessToken).toBeInstanceOf(AccessToken);
      expect(inspect({ accessToken })).not.toContain(accessToken.reveal());
    });

    it("pages through complete history in the app's conventions", async () => {
      const { connector, token } = await linked();
      const accounts = await connector.accounts(token, signal);
      const ids = new Set(accounts.map((a) => a.providerAccountId));
      expect(ids.size).toBeGreaterThan(0);
      expect(ids.size).toBe(accounts.length);
      for (const account of accounts) {
        cents(account.balanceCents);
        cents(account.availableCents);
        cents(account.creditLimitCents);
        expect(account.currency).toMatch(/^[A-Z]+$/);
        expect(account.raw).toBeTruthy();
      }
      const { added, cursor, history } = await allPages(connector, token);
      expect(history).toBe("historicalComplete");
      expect(added.length).toBeGreaterThan(0);
      expect(new Set(added.map((row) => row.providerId)).size).toBe(
        added.length,
      );
      for (const row of added) {
        expect(ids.has(row.providerAccountId)).toBe(true);
        expect(Number.isSafeInteger(row.amountCents)).toBe(true);
        date(row.date);
        expect(row.merchant).toBeTruthy();
        expect(row.description).toBeTruthy();
        expect(row.raw).toBeTruthy();
      }
      const again = await connector.syncPage(token, cursor, signal);
      expect(again.hasMore).toBe(false);
    });

    it("reports status, holdings and two years of investments", async () => {
      const { connector, token, today } = await linked();
      const accounts = await connector.accounts(token, signal);
      const ids = new Set(accounts.map((a) => a.providerAccountId));
      const status = await connector.status(token, signal);
      expect(status.error).toBeNull();
      if (status.consentExpiresAt !== null)
        expect(Number.isNaN(Date.parse(status.consentExpiresAt))).toBe(false);

      const portfolio = await connector.holdings(token, signal);
      const known = new Set(
        portfolio.securities.map((s) => s.providerSecurityId),
      );
      const positions = portfolio.holdings.map(
        (h) => `${h.providerAccountId} ${h.providerSecurityId}`,
      );
      expect(new Set(positions).size).toBe(positions.length);
      for (const holding of portfolio.holdings) {
        expect(ids.has(holding.providerAccountId)).toBe(true);
        expect(known.has(holding.providerSecurityId)).toBe(true);
        cents(holding.priceCents);
        cents(holding.valueCents);
        cents(holding.costBasisCents);
        if (holding.quantity !== null)
          expect(holding.quantity).toMatch(/^-?\d+(\.\d+)?$/);
      }

      const history = await connector.investmentHistory(token, today, signal);
      const traded = new Set(
        history.securities.map((s) => s.providerSecurityId),
      );
      for (const row of history.transactions) {
        expect(ids.has(row.providerAccountId)).toBe(true);
        expect(Number.isSafeInteger(row.amountCents)).toBe(true);
        cents(row.feesCents);
        date(row.date);
        const age = daysBetween(row.date, today);
        expect(age >= 0 && age <= HISTORY_DAYS).toBe(true);
        if (row.providerSecurityId !== null)
          expect(traded.has(row.providerSecurityId)).toBe(true);
      }
    });

    it("never puts the access token in what it returns", async () => {
      const { connector, token, today, itemId } = await linked();
      const results = [
        itemId,
        await connector.accounts(token, signal),
        await connector.status(token, signal),
        await connector.holdings(token, signal),
        await connector.investmentHistory(token, today, signal),
        await connector.syncPage(token, null, signal),
        await connector.startRepair(token, signal),
      ];
      expect(JSON.stringify(results)).not.toContain(token.reveal());
    });

    it("honours an abort on every call", async () => {
      const { connector, token, publicToken, today } = await linked();
      const stopped = AbortSignal.abort();
      const calls = [
        () => connector.startLink("bank", stopped),
        () => connector.startRepair(token, stopped),
        () => connector.exchange(publicToken, stopped),
        () => connector.syncPage(token, null, stopped),
        () => connector.accounts(token, stopped),
        () => connector.holdings(token, stopped),
        () => connector.investmentHistory(token, today, stopped),
        () => connector.status(token, stopped),
        () => connector.remove(token, stopped),
      ];
      for (const call of calls)
        await expect(call()).rejects.toMatchObject({ name: "AbortError" });
      // The aborted removal removed nothing.
      await expect(connector.accounts(token, signal)).resolves.toBeTruthy();
    });

    it("refuses wrong tokens and everything after removal", async () => {
      const { connector, token } = await linked();
      await expect(
        connector.exchange("not-a-public-token", signal),
      ).rejects.toBeInstanceOf(BankError);
      const wrong = new AccessToken("not-the-token");
      await expect(connector.accounts(wrong, signal)).rejects.toMatchObject(
        refused(),
      );
      await connector.remove(token, signal);
      for (const call of [
        () => connector.accounts(token, signal),
        () => connector.syncPage(token, null, signal),
        () => connector.status(token, signal),
        () => connector.startRepair(token, signal),
      ])
        await expect(call()).rejects.toMatchObject(refused());
    });
  });
}

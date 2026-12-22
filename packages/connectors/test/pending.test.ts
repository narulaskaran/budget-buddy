// Pending rows as the timeline settles them.
import { describe, expect, it } from "vitest";
import { matchPending } from "@budget-buddy/domain";
import type { BankTransaction, MockCase } from "../src/index.ts";
import { added, open, pull, TODAY } from "./helpers.ts";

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

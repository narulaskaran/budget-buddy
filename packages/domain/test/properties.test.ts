import assert from "node:assert/strict";
import { test } from "vitest";
import {
  decimalToCents,
  ledgerLines,
  matchPending,
  monthSummary,
  netSpend,
  netWorth,
  pairTransfers,
  reconcileSplits,
  splitError,
  spreadAmount,
  typeTransactions,
} from "../src/index.ts";
import { budgetFor, categoryBudget } from "../src/budget.ts";
import { activeTransactions } from "../src/typing.ts";
import type { Facts, Split, Transaction } from "../src/index.ts";
import { facts, shuffled, transaction } from "./generate.ts";
import { forAllSeeds } from "./random.ts";

const sum = (values: readonly number[]): number =>
  values.reduce((a, b) => a + b, 0);
const asOf = "2026-03-10";
const months = ["2026-01", "2026-02", "2026-03", "2026-04"];

test("spreading conserves the total", () => {
  forAllSeeds((r) => {
    const cents = r.int(-10_000_000, 10_000_000);
    const n = r.pick([1, 3, 6, 12]);
    const parts = spreadAmount(cents, n);
    assert.equal(parts.length, n);
    assert.equal(sum(parts), cents);
    assert.ok(parts.every((p) => Number.isInteger(p) && !Object.is(p, -0)));
    assert.equal(new Set(parts.slice(1)).size, n === 1 ? 0 : 1);
  }, 2000);
});

test("splits always sum to the parent, including after its amount changes", () => {
  forAllSeeds((r) => {
    const parent = { id: "p", amountCents: r.int(-100000, 100000) };
    let splits: Split[] = Array.from({ length: r.int(1, 4) }, (_, i) => ({
      id: `s${i}`,
      transactionId: "p",
      categoryId: "dining",
      amountCents: r.int(-5000, 5000),
    }));
    for (let change = 0; change < 4; change += 1) {
      parent.amountCents = r.int(-100000, 100000);
      splits = reconcileSplits(parent, splits);
      assert.equal(splitError(parent, splits), null);
      assert.ok(splits.filter((s) => s.flagged).length <= 1);
    }
  });
});

test("ledger lines add up to the active transactions they come from", () => {
  forAllSeeds((r) => {
    const f = facts(r);
    const lines = ledgerLines(f);
    for (const t of activeTransactions(f.transactions)) {
      assert.equal(
        sum(
          lines
            .filter((l) => l.transactionId === t.id)
            .map((l) => l.amountCents),
        ),
        t.amountCents,
      );
    }
    assert.equal(
      sum(lines.map((l) => l.amountCents)),
      sum(activeTransactions(f.transactions).map((t) => t.amountCents)),
    );
  });
});

test("adding transfers and income never changes spending", () => {
  forAllSeeds((r) => {
    const f = facts(r);
    // Amounts and merchants no generated row uses, so nothing can pair or refund against them.
    const added: Transaction[] = Array.from({ length: r.int(1, 8) }, (_, i) => {
      const amountCents = r.pick([
        -2_000_001, -1_000_000, 1_000_000, 2_000_001,
      ]);
      const income = r.chance(0.3);
      return {
        ...transaction(r, `added${i}`),
        amountCents,
        merchant: `Elsewhere ${i}`,
        pending: false,
        plaidPrimary: income
          ? "INCOME"
          : amountCents < 0
            ? "TRANSFER_OUT"
            : "TRANSFER_IN",
        plaidDetailed: "",
        userType: income ? "income" : "transfer",
      };
    }).map((t) => {
      // Half rely on Plaid and pairing alone rather than a stated type.
      if (r.chance(0.5)) return t;
      const { userType: _, ...rest } = t;
      return rest;
    });
    const before = monthSummary(f, { asOf });
    const after = monthSummary(
      { ...f, transactions: [...f.transactions, ...added] },
      { asOf },
    );
    for (const key of [
      "netSpendCents",
      "nonRecurringSpendCents",
      "recurringPaidCents",
      "freeToSpendCents",
    ] as const) {
      assert.equal(after[key], before[key], key);
    }
  });
});

test("an occurrence never counts in both Rp and Rr", () => {
  forAllSeeds((r) => {
    const f = facts(r);
    const all = monthSummary(f, { asOf });
    for (const occurrence of f.occurrences) {
      const without = monthSummary(
        { ...f, occurrences: f.occurrences.filter((o) => o !== occurrence) },
        { asOf },
      );
      // Removing it also changes typing, so only attribute Rp when net spend is unchanged.
      const inPaid =
        all.netSpendCents === without.netSpendCents &&
        all.recurringPaidCents !== without.recurringPaidCents;
      const inExpected =
        all.recurringExpectedCents !== without.recurringExpectedCents;
      assert.ok(!(inPaid && inExpected), occurrence.id);
      if (occurrence.skipped)
        assert.ok(!inPaid && !inExpected, `skipped ${occurrence.id}`);
    }
  });
});

test("a transaction joins at most one transfer pair, and every pair is legal", () => {
  forAllSeeds((r) => {
    const f = facts(r);
    const pairs = pairTransfers(f);
    const ids = pairs.flatMap((p) => [p.outId, p.inId]);
    assert.equal(new Set(ids).size, ids.length);
    for (const pair of pairs) {
      const out = f.transactions.find((t) => t.id === pair.outId);
      const into = f.transactions.find((t) => t.id === pair.inId);
      assert.ok(
        out &&
          into &&
          out.amountCents === -into.amountCents &&
          out.amountCents < 0,
      );
      assert.notEqual(out.accountId, into.accountId);
    }
  });
});

test("input order never matters for ledger facts", () => {
  forAllSeeds((r) => {
    const f = facts(r);
    const g: Facts = shuffled(r, f);
    assert.deepEqual(
      activeTransactions(g.transactions),
      activeTransactions(f.transactions),
    );
    assert.deepEqual(pairTransfers(g), pairTransfers(f));
    assert.deepEqual(typeTransactions(g), typeTransactions(f));
    assert.deepEqual(netWorth(g.accounts), netWorth(f.accounts));
    const lines = ledgerLines(f);
    assert.deepEqual(ledgerLines(g), lines);
    const mixed = r.shuffle(lines);
    assert.equal(netSpend(mixed), netSpend(lines));
    for (const month of months) {
      assert.deepEqual(
        monthSummary(g, { asOf, month }),
        monthSummary(f, { asOf, month }),
      );
      for (const id of ["groceries", "dining"]) {
        assert.equal(budgetFor(g, id, month), budgetFor(f, id, month));
        assert.deepEqual(
          categoryBudget(g, mixed, id, month),
          categoryBudget(f, lines, id, month),
        );
      }
    }
    for (const t of f.transactions) {
      assert.deepEqual(
        reconcileSplits(t, g.splits),
        reconcileSplits(t, f.splits),
      );
      const own = f.splits.filter((s) => s.transactionId === t.id);
      assert.equal(splitError(t, r.shuffle(own)), splitError(t, own));
    }
  });
});

test("pending matching ignores order and never gives a row away twice", () => {
  forAllSeeds((r) => {
    const rows = (prefix: string, pending: boolean): Transaction[] =>
      Array.from({ length: r.int(0, 6) }, (_, i) => ({
        ...transaction(r, `${prefix}${i}`),
        accountId: r.pick(["card", "checking"]),
        merchant: "Maple Market",
        pending,
        ...(!pending && r.chance(0.15)
          ? { pendingTransactionId: `p${r.int(0, 5)}` }
          : {}),
      }));
    const removed = rows("p", true);
    const posted = rows("q", false);
    const result = matchPending(removed, posted);
    assert.deepEqual(
      matchPending(r.shuffle(removed), r.shuffle(posted)),
      result,
    );
    assert.equal(
      new Set(result.carry.map((c) => c.postedId)).size,
      result.carry.length,
    );
    const answered = [...result.carry, ...result.ask]
      .map((c) => c.pendingId)
      .concat(result.unmatched);
    assert.deepEqual(answered.sort(), removed.map((p) => p.id).sort());
  }, 1000);
});

test("rounding agrees with exact decimal arithmetic", () => {
  forAllSeeds((r) => {
    const tenThousandths = r.int(-2_000_000_000, 2_000_000_000);
    const magnitude = Math.floor((Math.abs(tenThousandths) + 50) / 100);
    const expected =
      tenThousandths < 0 && magnitude !== 0 ? -magnitude : magnitude;
    assert.equal(
      decimalToCents(tenThousandths / 10000),
      expected,
      String(tenThousandths / 10000),
    );
  }, 20000);
});

test("purchases, paychecks and loan inflows never pair, and refunds never exceed a purchase", () => {
  forAllSeeds((r) => {
    const f = facts(r);
    const byId = new Map(f.transactions.map((t) => [t.id, t]));
    for (const id of pairTransfers(f).flatMap((p) => [p.outId, p.inId])) {
      const t = byId.get(id) as Transaction;
      assert.ok(
        t.userType === "transfer" ||
          !["INCOME", "GENERAL_MERCHANDISE"].includes(t.plaidPrimary ?? ""),
        id,
      );
      assert.ok(
        t.userType === "transfer" ||
          t.accountId !== "loan" ||
          t.amountCents < 0,
        id,
      );
    }
    const refunded = new Map<string, number>();
    for (const [id, typing] of typeTransactions(f)) {
      if (typing.refundOf === undefined) continue;
      refunded.set(
        typing.refundOf,
        (refunded.get(typing.refundOf) ?? 0) +
          (byId.get(id) as Transaction).amountCents,
      );
    }
    for (const [id, cents] of refunded)
      assert.ok(cents <= -(byId.get(id) as Transaction).amountCents, id);
  }, 1000);
});

import { describe, expect, test } from "vitest";
import {
  madeOf,
  matchVenmo,
  venmoBalance,
  type VenmoLine,
  type VenmoPayment,
} from "../src/index.ts";

const pay = (
  id: string,
  kind: VenmoPayment["kind"],
  amountCents: number,
  day: number,
  from: VenmoPayment["from"] = kind === "paid" ? "bank" : "balance",
): VenmoPayment => {
  const date = `2026-03-${String(day).padStart(2, "0")}`;
  return { id, kind, amountCents, at: `${date}T15:00:00Z`, date, from };
};
const line = (id: string, amountCents: number, day: number): VenmoLine => ({
  id,
  amountCents,
  date: `2026-03-${String(day).padStart(2, "0")}`,
});
const matches = (payments: VenmoPayment[], lines: VenmoLine[]) => {
  return Object.fromEntries(matchVenmo(payments, lines));
};

describe("which bank line a payment is", () => {
  test("by amount, direction and the days a bank takes", () => {
    expect(
      matches(
        [pay("lunch", "paid", 3415, 6), pay("out", "cash-out", 2459, 7)],
        [
          line("a", -3415, 9),
          line("b", 2459, 9),
          line("wrong way", 3415, 9),
          line("too early", -3415, 4),
          line("too late", -3415, 14),
        ],
      ),
    ).toEqual({ a: "lunch", b: "out" });
  });

  test("never what stayed in the balance", () => {
    expect(
      matches(
        [
          pay("in", "received", 3500, 6),
          pay("spent", "paid", 700, 6, "balance"),
        ],
        [line("a", 3500, 7), line("b", -700, 7), line("c", -3500, 7)],
      ),
    ).toEqual({});
  });

  test("two of the same size are told apart by days when they can be", () => {
    expect(
      matches(
        [pay("first", "paid", 700, 2), pay("second", "paid", 700, 9)],
        [line("a", -700, 4), line("b", -700, 12)],
      ),
    ).toEqual({ a: "first", b: "second" });
    // The later line fits only the second, which leaves the first for the other.
    expect(
      matches(
        [pay("first", "paid", 700, 2), pay("second", "paid", 700, 4)],
        [line("a", -700, 5), line("b", -700, 11)],
      ),
    ).toEqual({ a: "first", b: "second" });
  });

  test("equal ones go in order of day, in whatever order they come", () => {
    const payments = [pay("x", "paid", 700, 2), pay("y", "paid", 700, 3)];
    const lines = [line("a", -700, 5), line("b", -700, 6)];
    const inOrder = { a: "x", b: "y" };
    expect(matches(payments, lines)).toEqual(inOrder);
    expect(matches(payments.toReversed(), lines.toReversed())).toEqual(inOrder);
    // One email for two equal lines is only one of them.
    expect(matches([payments[0]!], lines)).toEqual({ a: "x" });
    // One too new for the first line still waits for the second.
    expect(matches([pay("z", "paid", 700, 7)], lines)).toEqual({ b: "z" });
  });

  test("what was matched stays, unless a line would go without", () => {
    const payments = [pay("x", "paid", 700, 2), pay("y", "paid", 700, 3)];
    const later = [line("b", -700, 6)];
    const held = new Map([["b", "x"]]);
    expect(matchVenmo(payments, later, held)).toEqual(held);
    // Only the first payment is old enough to be this line.
    const both = [line("a", -700, 1), ...later];
    expect(Object.fromEntries(matchVenmo(payments, both, held))).toEqual({
      a: "x",
      b: "y",
    });
    // A match the bank's own correction made impossible is dropped.
    expect(matchVenmo(payments, [line("b", -900, 6)], held).size).toBe(0);
  });
});

describe("what is in the balance", () => {
  const all = [
    pay("cash", "cash-out", 5000, 2),
    pay("in", "received", 3000, 3),
    pay("bank", "paid", 9900, 4),
    pay("out", "paid", 700, 5, "balance"),
  ];
  test("starts from the least that keeps it above zero", () => {
    expect(venmoBalance(all)).toBe(2300);
    expect(venmoBalance(all.toReversed())).toBe(2300);
    expect(venmoBalance([])).toBe(0);
  });
  test("goes on from the end of a day the user knows it for", () => {
    const known = { date: "2026-03-03", balanceCents: 10000 };
    expect(venmoBalance(all, known)).toBe(9300);
  });
});

describe("what a transfer to the bank is made of", () => {
  test("all that came in since the last one, less what was spent", () => {
    const out = pay("out", "cash-out", 2459, 7);
    const all = [
      pay("old", "received", 9900, 1),
      pay("last", "cash-out", 9900, 2),
      pay("dinner", "received", 2826, 3),
      pay("music", "paid", 367, 6, "balance"),
      pay("by bank", "paid", 1200, 6),
      out,
      pay("after", "received", 500, 8),
    ];
    const made = { received: ["dinner"], spent: ["music"], exact: true };
    expect(madeOf(out, all)).toEqual(made);
    expect(madeOf(out, all.toReversed())).toEqual(made);
  });

  test("says when it doesn't add up", () => {
    const out = pay("out", "cash-out", 5000, 7);
    expect(madeOf(out, [out, pay("in", "received", 3500, 3)])).toEqual({
      received: ["in"],
      spent: [],
      exact: false,
    });
    expect(madeOf(out, [out]).exact).toBe(false);
  });
});

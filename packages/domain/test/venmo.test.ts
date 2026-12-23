import { describe, expect, test } from "vitest";
import {
  madeOf,
  matchVenmo,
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
  const { matched, unsure } = matchVenmo(payments, lines);
  return {
    matched: Object.fromEntries(matched),
    unsure: Object.fromEntries(unsure),
  };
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
    ).toEqual({ matched: { a: "lunch", b: "out" }, unsure: {} });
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
    ).toEqual({ matched: {}, unsure: {} });
  });

  test("two of the same size are told apart by days when they can be", () => {
    expect(
      matches(
        [pay("first", "paid", 700, 2), pay("second", "paid", 700, 9)],
        [line("a", -700, 4), line("b", -700, 12)],
      ),
    ).toEqual({ matched: { a: "first", b: "second" }, unsure: {} });
    // The later line fits only the second, which leaves the first for the other.
    expect(
      matches(
        [pay("first", "paid", 700, 2), pay("second", "paid", 700, 4)],
        [line("a", -700, 5), line("b", -700, 11)],
      ),
    ).toEqual({ matched: { a: "first", b: "second" }, unsure: {} });
  });

  test("otherwise nothing is guessed, in whatever order they come", () => {
    const payments = [pay("x", "paid", 700, 2), pay("y", "paid", 700, 3)];
    const lines = [line("a", -700, 5), line("b", -700, 6)];
    const asked = { a: ["x", "y"], b: ["x", "y"] };
    expect(matches(payments, lines)).toEqual({ matched: {}, unsure: asked });
    expect(matches(payments, lines.toReversed())).toEqual({
      matched: {},
      unsure: asked,
    });
    // One email for two equal lines: either could be it.
    expect(matches([payments[0]!], lines)).toEqual({
      matched: {},
      unsure: { a: ["x"], b: ["x"] },
    });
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

import { expect, test } from "vitest";
import { backtest } from "../src/backtest.ts";
import { classify, trainClassifier, type Label } from "../src/classifier.ts";

const label = (merchant: string, answer: string, more = {}): Label => ({
  merchant,
  description: merchant,
  bankNote: null,
  amountCents: -1200,
  date: "2026-03-02",
  accountId: "card",
  plaidPrimary: null,
  plaidDetailed: null,
  hint: null,
  answer,
  ...more,
});
const train = (labels: Label[], more: string[] = []) =>
  trainClassifier(labels, [...labels.map((l) => l.answer), ...more]);
const repeat = <T>(count: number, make: (i: number) => T) =>
  Array.from({ length: count }, (_, i) => make(i));
const best = (labels: Label[], example: Label) =>
  classify(train(labels), example)[0]!;

const shops = repeat(5, () => [
  label("Heron Coffee", "coffee"),
  label("Corner Market", "groceries"),
]).flat();

test("learns a merchant, and one with a similar name", () => {
  expect(best(shops, label("Heron Coffee", "?")).answer).toBe("coffee");
  expect(best(shops, label("HERON COFFEE #482", "?")).answer).toBe("coffee");
  expect(best(shops, label("Elm Market", "?")).answer).toBe("groceries");
});

test("chances add up to one, likeliest first", () => {
  const guesses = classify(train(shops), shops[0]!);
  expect(guesses.reduce((sum, g) => sum + g.confidence, 0)).toBeCloseTo(1);
  expect(guesses[0]!.confidence).toBeGreaterThan(guesses[1]!.confidence);
});

test("one merchant in two categories is told apart by amount", () => {
  const mixed = repeat(8, (i) => [
    label("Bazaar", "household", { amountCents: -900 - i }),
    label("Bazaar", "electronics", { amountCents: -40000 - i }),
  ]).flat();
  const at = (amountCents: number) =>
    best(mixed, label("Bazaar", "?", { amountCents })).answer;
  expect(at(-950)).toBe("household");
  expect(at(-40500)).toBe("electronics");
});

test("a new merchant follows where the bank's category usually goes", () => {
  const labels = [
    ...repeat(6, (i) =>
      label(`Diner ${"abcdef"[i]}`, "eating-out", { plaidDetailed: "R" }),
    ),
    ...repeat(6, (i) =>
      label(`Shop ${"abcdef"[i]}`, "clothes", { plaidDetailed: "C" }),
    ),
  ];
  const guess = best(labels, label("Zola", "?", { plaidDetailed: "R" }));
  expect(guess.answer).toBe("eating-out");
});

test("changing the labels changes its mind, and undoing them undoes it", () => {
  const before = train(shops);
  const moved = [...shops, ...repeat(8, () => label("Heron Coffee", "dates"))];
  expect(best(moved, shops[0]!).answer).toBe("dates");
  expect(train(shops).weights).toEqual(before.weights);
});

test("starts from the bank's category, and labels pull it away", () => {
  const diner = (name: string, answer: string) =>
    label(name, answer, { plaidDetailed: "R", hint: "food" });
  const fresh = classify(train([], ["food", "dates", "fun"]), diner("A", "?"));
  expect(fresh[0]!.answer).toBe("food");
  expect(fresh[0]!.confidence).toBeLessThan(1);
  const moved = repeat(4, () => diner("Trattoria", "dates"));
  const model = train(moved, ["food", "fun"]);
  expect(classify(model, diner("Trattoria", "?"))[0]!.answer).toBe("dates");
});

test("a category without labels can only be the bank's idea", () => {
  const guess = classify(train(shops, ["new"]), shops[0]!);
  expect(guess.map((g) => g.answer)).toContain("new");
  expect(guess[0]!.answer).toBe("coffee");
});

test("refuses a label whose category it was not told of", () => {
  expect(() => trainClassifier(shops, ["coffee"])).toThrow(
    "not among the choices",
  );
});

test("empty text and a zero amount still give real numbers", () => {
  const blank = label("", "other", { amountCents: 0 });
  for (const { confidence } of classify(train([...shops, blank]), blank))
    expect(confidence).toBeGreaterThan(0);
});

test("the backtest never sees the answer it is asked for", () => {
  // Every merchant is new and nothing links it to its answer.
  const trials = repeat(40, (i) =>
    label(String.fromCharCode(0x4e00 + i).repeat(6), `c${i}`, { hint: "c0" }),
  );
  const { tested, groups, bars } = backtest(
    trials,
    trials.map((t) => t.answer),
  );
  expect(tested).toBe(30);
  const all = groups.find((g) => g.name === "all")!;
  expect(all.model).toEqual({ right: 0, of: 30 });
  expect(all.hint).toEqual({ right: 0, of: 30 });
  expect(groups.find((g) => g.name === "new merchant")!.memory.of).toBe(30);
  for (const { together } of bars)
    expect(together).toEqual({ right: 0, of: 30 });
});

test("a seed teaches less than a person", () => {
  const seeds = repeat(3, () => label("Bazaar", "gifts", { weight: 0.2 }));
  const own = repeat(3, () => label("Bazaar", "household"));
  const ask = (labels: Label[]) =>
    classify(train(labels, ["gifts", "household"]), label("Bazaar", "?"))[0]!;
  expect(ask(seeds).answer).toBe("gifts");
  expect(ask([...seeds, ...own]).answer).toBe("household");
  expect(ask([...own, ...seeds]).answer).toBe("household");
});

test("the backtest guesses every later label once, and refuses a wrong order", () => {
  const trials = repeat(330, (i) =>
    i % 2 ? label("Heron", "coffee") : label("Market", "groceries"),
  );
  const { tested, groups } = backtest(trials, ["coffee", "groceries"]);
  expect(tested).toBe(320);
  expect(groups[0]!.model).toEqual({ right: 320, of: 320 });
  expect(groups[0]!.memory).toEqual({ right: 320, of: 320 });
  expect(groups[0]!.hint.right).toBe(0);
  expect(() =>
    backtest(
      [label("A", "a"), label("A", "a", { date: "2026-01-01" })],
      ["a", "b"],
    ),
  ).toThrow("oldest first");
});

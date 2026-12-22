import assert from "node:assert/strict";
import { test } from "vitest";
import * as fixtures from "../src/fixtures/index.ts";
import {
  ledgerLines,
  matchPending,
  monthSummary,
  netWorth,
  plaidAmountToCents,
  plaidBalanceToCents,
  typeTransactions,
} from "../src/index.ts";

/** Compares only the keys the fixture states. */
const pick = (actual: object, expected: object): object =>
  Object.fromEntries(
    Object.keys(expected).map((key) => [
      key,
      (actual as Record<string, unknown>)[key],
    ]),
  );

for (const scenario of [
  ...fixtures.specScenarios,
  ...fixtures.ruleScenarios,
  ...fixtures.typeScenarios,
]) {
  for (const step of scenario.steps) {
    test(`${scenario.name}: ${step.label}`, () => {
      const { facts, expected, asOf } = step;
      const summary = monthSummary(facts, {
        asOf,
        ...(expected.monthOf ? { month: expected.monthOf } : {}),
      });
      if (expected.month)
        assert.deepEqual(pick(summary, expected.month), expected.month);
      if (expected.effectiveCents) {
        const effective = Object.fromEntries(
          summary.categories.map((c) => [c.categoryId, c.effectiveCents]),
        );
        assert.deepEqual(
          pick(effective, expected.effectiveCents),
          expected.effectiveCents,
        );
      }
      for (const [id, typing] of Object.entries(expected.types ?? {})) {
        const actual = typeTransactions(facts).get(id);
        assert.ok(actual, id);
        assert.deepEqual(pick(actual, typing), typing, id);
      }
      if (expected.lines) {
        const [first] = expected.lines;
        assert.ok(first);
        assert.deepEqual(
          ledgerLines(facts).map((line) => pick(line, first)),
          expected.lines,
        );
      }
      if (expected.netWorth)
        assert.deepEqual(netWorth(facts.accounts), expected.netWorth);
    });
  }
}

test("card payment: March spend is zero on every day", () => {
  const scenario = fixtures.specScenarios.find(
    (s) => s.name === "card-payment-is-not-spending",
  );
  assert.ok(scenario);
  for (const step of scenario.steps.filter((s) =>
    s.asOf.startsWith("2026-03"),
  )) {
    for (let day = 1; day <= 31; day += 1) {
      const asOf = `2026-03-${String(day).padStart(2, "0")}`;
      assert.equal(
        monthSummary(step.facts, { asOf }).netSpendCents,
        0,
        `${step.label} ${asOf}`,
      );
      assert.equal(
        monthSummary(step.facts, { asOf, month: "2026-02" }).netSpendCents,
        80000,
      );
    }
  }
});

for (const c of fixtures.amountConversions) {
  test(`amount conversion: ${c.name}`, () =>
    assert.equal(plaidAmountToCents(c.plaidAmount), c.cents));
}
for (const c of fixtures.balanceConversions) {
  test(`balance conversion: ${c.name}`, () =>
    assert.equal(plaidBalanceToCents(c.plaidCurrent, c.accountKind), c.cents));
}
for (const c of fixtures.pendingCases) {
  test(`pending match: ${c.name}`, () =>
    assert.deepEqual(matchPending(c.removedPending, c.posted), c.expected));
}

test("fixtures are plain data that survives JSON", () => {
  const data = { ...fixtures };
  const check = (value: unknown, path: string): void => {
    if (value === null || ["string", "boolean"].includes(typeof value)) return;
    if (typeof value === "number")
      return assert.ok(Number.isFinite(value) && !Object.is(value, -0), path);
    assert.ok(
      Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype,
      `${path} is not plain data`,
    );
    for (const [key, child] of Object.entries(value as object))
      check(child, `${path}.${key}`);
  };
  for (const [name, value] of Object.entries(data)) check(value, name);
});

test("scenario names are unique", () => {
  const names = [
    ...fixtures.specScenarios,
    ...fixtures.ruleScenarios,
    ...fixtures.typeScenarios,
  ].map((s) => s.name);
  assert.equal(new Set(names).size, names.length);
});

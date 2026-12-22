import { describe, expect, test } from "vitest";
import {
  compileRules,
  ruleError,
  type Rule,
  type RuleCondition,
  type RuleSubject,
} from "../src/index.ts";

const subject = (over: Partial<RuleSubject> = {}): RuleSubject => ({
  description: "CARD 12 CORNER CAFÉ",
  merchant: "Corner Café",
  merchantByUser: false,
  amountCents: -1250,
  accountId: "a1",
  type: "regular",
  typeByUser: false,
  note: null,
  noteByUser: false,
  ...over,
});

const rule = (
  id: string,
  conditions: RuleCondition[],
  actions: Rule["actions"],
  stop = false,
): Rule => ({ id, conditions: { all: conditions }, actions, stop });

const matches = (
  condition: RuleCondition,
  over: Partial<RuleSubject> = {},
): boolean =>
  compileRules([rule("r", [condition], { reviewed: true })])(subject(over))
    .matched.length === 1;

describe("conditions", () => {
  const cases: [RuleCondition, boolean, Partial<RuleSubject>?][] = [
    [{ field: "description", op: "contains", value: "corner" }, true],
    [{ field: "description", op: "startsWith", value: "card 12" }, true],
    [{ field: "description", op: "startsWith", value: "corner" }, false],
    [{ field: "description", op: "eq", value: "card 12 corner café" }, true],
    [{ field: "description", op: "eq", value: "card 12" }, false],
    [{ field: "description", op: "matches", value: "card \\d+ " }, true],
    [{ field: "description", op: "matches", value: "^corner" }, false],
    [{ field: "merchant", op: "eq", value: "CORNER CAFE\u0301" }, true],
    [{ field: "amount", op: "eq", value: 1250 }, true],
    [{ field: "amount", op: "eq", value: 1251 }, false],
    [{ field: "amount", op: "between", value: { minCents: 1250 } }, true],
    [{ field: "amount", op: "between", value: { maxCents: 1249 } }, false],
    [
      {
        field: "amount",
        op: "between",
        value: { minCents: 1000, maxCents: 1250 },
      },
      true,
    ],
    [{ field: "direction", op: "eq", value: "out" }, true],
    [{ field: "direction", op: "eq", value: "in" }, false],
    [{ field: "direction", op: "eq", value: "out" }, false, { amountCents: 0 }],
    [{ field: "account", op: "eq", value: "a1" }, true],
    [{ field: "account", op: "eq", value: "a2" }, false],
    [{ field: "type", op: "eq", value: "regular" }, true],
    [{ field: "type", op: "eq", value: "transfer" }, false],
    [{ field: "note", op: "contains", value: "trip" }, true, { note: "Trip" }],
    // A missing note matches nothing, so "not" matches it.
    [{ field: "note", op: "contains", value: "trip" }, false],
    [{ field: "note", op: "contains", value: "trip", not: true }, true],
    [{ field: "note", op: "matches", value: ".*" }, false],
    [{ field: "note", op: "matches", value: ".*", not: true }, true],
    [{ field: "type", op: "eq", value: "income", not: true }, true],
  ];
  test.each(cases)("%j is %s", (condition, expected, over) => {
    expect(matches(condition, over)).toBe(expected);
    expect(matches({ ...condition, not: !condition.not }, over)).toBe(
      !expected,
    );
  });

  test("any needs one, all needs every one", () => {
    const list: RuleCondition[] = [
      { field: "direction", op: "eq", value: "in" },
      { field: "account", op: "eq", value: "a1" },
    ];
    const run = (conditions: Rule["conditions"]) =>
      compileRules([
        { id: "r", conditions, actions: { excluded: true }, stop: false },
      ])(subject()).excluded;
    expect(run({ any: list })).toBe(true);
    expect(run({ all: list })).toBeUndefined();
  });

  test("a pattern that stalls a backtracking engine finishes at once", () => {
    const started = performance.now();
    expect(
      matches(
        { field: "description", op: "matches", value: "(a+)+$" },
        { description: "a".repeat(20000) + "!" },
      ),
    ).toBe(false);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("order", () => {
  const all: RuleCondition[] = [{ field: "account", op: "eq", value: "a1" }];

  test("a later rule wins field by field, tags add up", () => {
    const outcome = compileRules([
      rule("1", all, { categoryId: "c1", note: "one", tags: ["t1"] }),
      rule("2", all, { categoryId: "c2", tags: ["t2", "t1"] }),
    ])(subject());
    expect(outcome).toEqual({
      categoryId: "c2",
      note: "one",
      tags: ["t1", "t2"],
      matched: ["1", "2"],
    });
  });

  test("stop ends the run only when the rule matches", () => {
    const run = compileRules([
      rule(
        "1",
        [{ field: "account", op: "eq", value: "other" }],
        { note: "x" },
        true,
      ),
      rule("2", all, { categoryId: "c1" }, true),
      rule("3", all, { categoryId: "c2" }),
    ]);
    expect(run(subject())).toMatchObject({ categoryId: "c1", matched: ["2"] });
  });

  test("later rules see what earlier ones set, unless the user chose", () => {
    const run = compileRules([
      rule("1", all, { merchant: "Cafe", note: "coffee", type: "transfer" }),
      rule(
        "2",
        [
          { field: "merchant", op: "eq", value: "cafe" },
          { field: "note", op: "eq", value: "coffee" },
          { field: "type", op: "eq", value: "transfer" },
        ],
        { categoryId: "c1" },
      ),
    ]);
    expect(run(subject()).categoryId).toBe("c1");
    expect(run(subject({ merchantByUser: true })).categoryId).toBeUndefined();
    expect(run(subject({ noteByUser: true })).categoryId).toBeUndefined();
    expect(run(subject({ typeByUser: true })).categoryId).toBeUndefined();
  });
});

describe("impossible or empty rules say what is wrong", () => {
  const text = { field: "merchant", op: "eq", value: "x" };
  const ok = { reviewed: true };
  const bad: [string, unknown, unknown][] = [
    ["conditions", { all: [] }, ok],
    ["conditions", { any: [] }, ok],
    ["conditions", {}, ok],
    ["conditions", { all: [text], any: [text] }, ok],
    ["conditions.all.0.value", { all: [{ ...text, value: " " }] }, ok],
    ["conditions.all.0.op", { all: [{ ...text, op: "between" }] }, ok],
    ["conditions.all.0.field", { all: [{ ...text, field: "date" }] }, ok],
    [
      "conditions.all.0.value",
      { all: [{ field: "description", op: "matches", value: "(" }] },
      ok,
    ],
    [
      "conditions.all.0.value",
      { all: [{ field: "description", op: "matches", value: "(a)\\1" }] },
      ok,
    ],
    [
      "conditions.all.0.value",
      {
        all: [
          {
            field: "description",
            op: "matches",
            value: "(a{1000})".repeat(20),
          },
        ],
      },
      ok,
    ],
    [
      "conditions.all.0.value",
      { all: [{ field: "amount", op: "eq", value: 1.5 }] },
      ok,
    ],
    [
      "conditions.all.0.value",
      { all: [{ field: "amount", op: "eq", value: -100 }] },
      ok,
    ],
    [
      "conditions.all.0.value",
      { all: [{ field: "amount", op: "between", value: {} }] },
      ok,
    ],
    [
      "conditions.all.0.value",
      {
        all: [
          {
            field: "amount",
            op: "between",
            value: { minCents: 2, maxCents: 1 },
          },
        ],
      },
      ok,
    ],
    [
      "conditions",
      {
        all: [
          { field: "amount", op: "between", value: { minCents: 500 } },
          { field: "amount", op: "eq", value: 100 },
        ],
      },
      ok,
    ],
    ["conditions", { all: [text, { ...text, value: "y" }] }, ok],
    ["conditions", { all: [text, { ...text, value: "X", not: true }] }, ok],
    [
      "conditions",
      {
        all: [
          { field: "direction", op: "eq", value: "in", not: true },
          { field: "direction", op: "eq", value: "out", not: true },
        ],
      },
      ok,
    ],
    ["conditions", null, ok],
    ["conditions", [text], ok],
    ["conditions", { all: Array(21).fill(text) }, ok],
    ["conditions.all.0", { all: ["merchant"] }, ok],
    ["conditions.all.0", { all: [{ ...text, extra: 1 }] }, ok],
    ["conditions.all.0.not", { all: [{ ...text, not: "yes" }] }, ok],
    [
      "conditions.all.0.value",
      { all: [{ ...text, value: "x".repeat(201) }] },
      ok,
    ],
    [
      "conditions.all.0.value",
      { all: [{ field: "direction", op: "eq", value: "up" }] },
      ok,
    ],
    [
      "conditions.all.0.value",
      { all: [{ field: "type", op: "eq", value: "spending" }] },
      ok,
    ],
    [
      "conditions.all.0.value",
      { all: [{ field: "amount", op: "between", value: { min: 1 } }] },
      ok,
    ],
    [
      "conditions.all.0.value",
      { all: [{ field: "amount", op: "between", value: { minCents: -1 } }] },
      ok,
    ],
    ["actions", { all: [text] }, {}],
    ["actions.tags", { all: [text] }, { tags: [] }],
    ["actions.tags", { all: [text] }, { tags: ["a", "a"] }],
    ["actions.merchant", { all: [text] }, { merchant: "  " }],
    ["actions.note", { all: [text] }, { note: "" }],
    ["actions.type", { all: [text] }, { type: "spending" }],
    ["actions.excluded", { all: [text] }, { excluded: 1 }],
    ["actions.amount", { all: [text] }, { amount: 1 }],
  ];
  test.each(bad)("%s: %j %j", (field, conditions, actions) => {
    expect(ruleError(conditions, actions)).toMatchObject({ field });
  });

  test("values at the edges are accepted", () => {
    for (const conditions of [
      { all: [{ field: "amount", op: "eq", value: 0 }] },
      { all: [{ field: "amount", op: "eq", value: 1_000_000_000_000 }] },
      {
        all: [
          {
            field: "amount",
            op: "between",
            value: { minCents: 5, maxCents: 5 },
          },
          { field: "amount", op: "eq", value: 5 },
        ],
      },
      { all: Array(20).fill({ ...text, value: "x".repeat(200) }) },
      {
        all: [
          { field: "type", op: "eq", value: "income", not: true },
          { field: "type", op: "eq", value: "transfer", not: true },
          { field: "merchant", op: "eq", value: "y", not: true },
          text,
        ],
      },
    ])
      expect(ruleError(conditions, ok)).toBeNull();
    expect(
      ruleError(
        {
          all: ["regular", "income", "transfer"].map((value) => ({
            field: "type",
            op: "eq",
            value,
            not: true,
          })),
        },
        ok,
      ),
    ).not.toBeNull();
  });

  test("any may hold opposites", () => {
    expect(
      ruleError({ any: [text, { ...text, value: "y" }] }, { excluded: false }),
    ).toBeNull();
  });
});

import { describe, expect, test } from "vitest";
import {
  changesOf,
  covers,
  doing,
  draftFrom,
  newAction,
  readDraft,
  ruleName,
  sameForAll,
  sentence,
  spoken,
  whyHeld,
  withAction,
  writeDraft,
  type Actions,
  type Condition,
  type Sample,
} from "./words.ts";

const names = {
  category: (id: string) => ({ food: "Food", fun: "Fun" })[id],
  account: (id: string) => ({ card: "Travel card" })[id],
  tag: (id: string) => ({ trip: "Trip", home: "Home" })[id],
};
const say = (
  list: Condition[],
  actions: Actions,
  extra: { any?: boolean; stop?: boolean } = {},
) =>
  spoken(
    sentence(
      {
        conditions: extra.any ? { any: list } : { all: list },
        actions,
        stop: extra.stop,
      },
      names,
    ),
  );
const merchant: Condition = {
  field: "merchant",
  op: "contains",
  value: "cafe",
};

describe("a rule in words", () => {
  test("joins what it looks for and what it does", () => {
    expect(say([merchant], { categoryId: "food" })).toBe(
      "When the merchant contains cafe, set the category to Food.",
    );
    expect(
      say(
        [
          merchant,
          { field: "direction", op: "eq", value: "out" },
          { field: "account", op: "eq", value: "card", not: true },
        ],
        { tags: ["trip", "home"], reviewed: true, merchant: "Cafe" },
        { any: true, stop: true },
      ),
    ).toBe(
      "When the merchant contains cafe, money goes out or it isn’t in Travel card, rename it Cafe, tag it Trip, Home and mark it reviewed, then skip the rules below.",
    );
  });

  test.each([
    [{ minCents: 500 }, false, "is $5 or more"],
    [{ maxCents: 2050 }, true, "isn’t $20.50 or less"],
    [{ minCents: 500, maxCents: 1000 }, false, "is between $5 and $10"],
    [{ minCents: 500, maxCents: 500 }, false, "is $5"],
  ])("amounts %j, not %s", (value, not, words) => {
    expect(
      say([{ field: "amount", op: "between", value, not }], {
        excluded: true,
      }),
    ).toBe(`When the amount ${words}, leave it out of the totals.`);
  });

  test("a name that is gone says so, and a stored name fits", () => {
    expect(say([merchant], { categoryId: "x" })).toContain("something deleted");
    const long = sentence(
      {
        conditions: { all: [{ ...merchant, value: "a".repeat(400) }] },
        actions: { note: "x" },
      },
      names,
    );
    expect(ruleName(long)).toHaveLength(200);
  });
});

describe("the editor's rows", () => {
  const all: Condition[] = [
    ...["eq", "contains", "startsWith", "matches"].flatMap((op) =>
      [{}, { not: true }].map(
        (not) => ({ field: "note", op, value: "a b", ...not }) as Condition,
      ),
    ),
    { field: "amount", op: "eq", value: 0 },
    { field: "amount", op: "eq", value: 1999, not: true },
    { field: "amount", op: "between", value: { minCents: 500 } },
    { field: "amount", op: "between", value: { maxCents: 0 } },
    { field: "amount", op: "between", value: { minCents: 1, maxCents: 2 } },
    {
      field: "amount",
      op: "between",
      value: { minCents: 1, maxCents: 2 },
      not: true,
    },
    { field: "direction", op: "eq", value: "in" },
    { field: "account", op: "eq", value: "card" },
    { field: "type", op: "eq", value: "income", not: true },
  ];
  const actions: Actions = {
    categoryId: "food",
    tags: ["trip"],
    merchant: "Cafe",
    type: "transfer",
    excluded: false,
    reviewed: false,
    note: "hello",
  };

  test("open and save the same rule", () => {
    for (const conditions of [{ all }, { any: all }])
      expect(
        writeDraft(readDraft({ conditions, actions, stop: true })),
      ).toEqual({ conditions, actions, complete: true });
  });

  test("the opposite of a one-sided amount or a direction is the other side", () => {
    const back = (c: Condition) =>
      writeDraft(readDraft({ conditions: { all: [c] }, actions, stop: false }))
        .conditions;
    expect(
      back({
        field: "amount",
        op: "between",
        value: { minCents: 500 },
        not: true,
      }),
    ).toEqual({
      all: [{ field: "amount", op: "between", value: { maxCents: 499 } }],
    });
    expect(
      back({
        field: "amount",
        op: "between",
        value: { maxCents: 500 },
        not: true,
      }),
    ).toEqual({
      all: [{ field: "amount", op: "between", value: { minCents: 501 } }],
    });
    expect(
      back({ field: "direction", op: "eq", value: "in", not: true }),
    ).toEqual({ all: [{ field: "direction", op: "eq", value: "out" }] });
  });

  test("something still empty keeps it from being saved", () => {
    const draft = readDraft({
      conditions: { all: [merchant] },
      actions: { categoryId: "food" },
      stop: false,
    });
    expect(writeDraft(draft).complete).toBe(true);
    const blank = { ...draft.conditions[0]!, text: "  " };
    expect(writeDraft({ ...draft, conditions: [blank] })).toMatchObject({
      conditions: null,
      complete: false,
    });
    const undecided = [{ ...draft.actions[0]!, text: "" }];
    expect(writeDraft({ ...draft, actions: undecided })).toEqual({
      conditions: { all: [merchant] },
      actions: {},
      complete: false,
    });
  });
});

describe("a rule from a transaction", () => {
  const bank = {
    merchant: "Cafe",
    merchantSource: "provider",
    bankMerchant: "Cafe",
    categoryId: "food",
    type: "regular",
    typeReason: "user",
  };
  test("files the merchant the same way", () => {
    expect(writeDraft(draftFrom({ ...bank, typeReason: null }))).toEqual({
      conditions: { all: [{ field: "merchant", op: "eq", value: "Cafe" }] },
      actions: { categoryId: "food" },
      complete: true,
    });
  });
  test("looks for the bank's name when someone renamed it, and renames the rest", () => {
    expect(
      writeDraft(
        draftFrom({ ...bank, bankMerchant: "CAFE 12", merchantSource: "user" }),
      ),
    ).toMatchObject({
      conditions: {
        all: [{ field: "merchant", op: "eq", value: "CAFE 12" }],
      },
      actions: { categoryId: "food", type: "regular", merchant: "Cafe" },
    });
  });
});

test("before and after say only what differs, and why something stays", () => {
  const before = {
    merchant: "CAFE",
    categoryId: null,
    type: "regular",
    note: null,
    excluded: false,
    reviewed: false,
    tagIds: ["home"],
  };
  const sample = {
    before,
    after: {
      ...before,
      merchant: "Cafe",
      categoryId: "food",
      excluded: true,
      tagIds: ["home", "trip"],
    },
  } as Sample;
  expect(changesOf(sample, names)).toEqual([
    { from: "Uncategorized", to: "Food" },
    { from: "CAFE", to: "Cafe" },
    { from: "No tag", to: "#Trip" },
    { from: "In the totals", to: "Left out" },
  ]);
  expect(whyHeld(["category"])).toBe("You chose its category.");
  expect(whyHeld(["category", "type", "notes"])).toBe(
    "You chose its category, chose its type and wrote its note.",
  );
});

test("a transfer without a category lacks nothing", () => {
  const row = {
    merchant: "CARD",
    categoryId: "food",
    type: "regular",
    note: null,
    excluded: false,
    reviewed: false,
    tagIds: [],
  };
  expect(
    changesOf(
      {
        before: row,
        after: { ...row, categoryId: null, type: "transfer" },
      } as unknown as Sample,
      names,
    ),
  ).toEqual([
    { from: "Food", to: "No category" },
    { from: "Spending", to: "Transfer" },
  ]);
});

describe("what a rule counts as decides its category", () => {
  const types = { food: "regular", pay: "income" } as const;
  const typeOf = (id: string) => types[id as keyof typeof types];
  const category = { ...newAction("category"), text: "pay" };
  const note = { ...newAction("note"), text: "hello" };
  const short = (rows: { kind: string; text: string }[]) =>
    rows.map(({ kind, text }) => [kind, text]);

  test("a type starts as the category’s, and stands before it", () => {
    expect(
      short(withAction([note, category], newAction("type"), typeOf)),
    ).toEqual([
      ["type", "income"],
      ["category", "pay"],
      ["note", "hello"],
    ]);
    // With no category to follow it is spending.
    expect(short(withAction([note], newAction("type"), typeOf))).toEqual([
      ["type", "regular"],
      ["note", "hello"],
    ]);
  });

  test("changing it lets go of a category that no longer fits, and of no other", () => {
    const type = { ...newAction("type"), text: "income" };
    const rows = [type, category, note];
    expect(
      short(withAction(rows, { ...type, text: "regular" }, typeOf)),
    ).toEqual([
      ["type", "regular"],
      ["category", ""],
      ["note", "hello"],
    ]);
    expect(short(withAction(rows, { ...note, text: "bye" }, typeOf))).toEqual([
      ["type", "income"],
      ["category", "pay"],
      ["note", "bye"],
    ]);
  });
});

describe("the same for all with a name", () => {
  const untouched = {
    merchant: "CORNER CAFE",
    merchantSource: "provider",
    bankMerchant: "CORNER CAFE",
    categoryId: "food",
    categorySource: "provider",
    userType: null,
    reviewed: false,
    splits: [],
  };
  const all = [{ field: "merchant", op: "eq", value: "CORNER CAFE" }];

  test("repeats what was set by hand and nothing else", () => {
    expect(sameForAll(untouched)).toBeNull();
    expect(sameForAll({ ...untouched, categorySource: "rule" })).toBeNull();
    expect(
      sameForAll({ ...untouched, userType: "transfer", reviewed: true }),
    ).toEqual({
      conditions: { all },
      actions: { type: "transfer", reviewed: true },
    });
    expect(
      sameForAll({
        ...untouched,
        categorySource: "user",
        merchant: "Corner Cafe",
        merchantSource: "user",
      }),
    ).toEqual({
      conditions: { all },
      actions: { categoryId: "food", merchant: "Corner Cafe" },
    });
  });

  test("leaves a split's category alone, and needs a name to look for", () => {
    const filed = { ...untouched, categorySource: "user" };
    expect(sameForAll({ ...filed, splits: [{}] })).toBeNull();
    expect(sameForAll({ ...filed, bankMerchant: " " })).toBeNull();
  });

  test("knows a rule that does it already", () => {
    const wanted = sameForAll({ ...untouched, userType: "transfer" })!;
    const rule = { ...wanted, enabled: true };
    expect(covers(rule, wanted)).toBe(true);
    expect(covers({ ...rule, enabled: false }, wanted)).toBe(false);
    expect(covers({ ...rule, actions: { type: "income" } }, wanted)).toBe(
      false,
    );
    const [is] = all as Condition[];
    for (const other of [
      { ...is!, not: true },
      { ...is!, op: "contains" as const },
      { ...is!, value: "SOMEWHERE ELSE" },
    ])
      expect(covers({ ...rule, conditions: { all: [other] } }, wanted)).toBe(
        false,
      );
    expect(covers({ ...rule, conditions: { all: [is!, is!] } }, wanted)).toBe(
      false,
    );
  });

  test("says what it will do", () => {
    expect(doing({ type: "transfer", reviewed: true }, names)).toBe(
      "Count it as a transfer and mark it reviewed",
    );
  });
});

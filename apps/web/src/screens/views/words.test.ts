import { expect, test } from "vitest";
import {
  describe as inWords,
  EXAMPLES,
  fileName,
  fit,
  firstDraft,
  linesOf,
  rowsBehind,
  toCsv,
  type Draft,
  type Result,
  type SavedQuery,
} from "./words.ts";

const today = "2026-03-18";
const month = { last: 1, unit: "month", until: "today" } as const;
const draft = (query: Partial<SavedQuery>, show: Draft["show"] = "bars") =>
  fit(
    { name: "", show, query: { measure: "spending", range: month, ...query } },
    today,
  );

test("the first draft and the examples already fit", () => {
  for (const each of [firstDraft, ...EXAMPLES])
    expect(fit(each, today)).toEqual(each);
});

test("a change that makes something unfitting puts it right", () => {
  // No groups left: only a figure, with no list to cut or order.
  expect(draft({ groupBy: [], limit: 5, sort: "label" }, "donut")).toEqual({
    name: "",
    show: "figure",
    query: { measure: "spending", range: month },
  });
  // Money in and out has no donut.
  expect(draft({ measure: "net", groupBy: ["category"] }, "donut").show).toBe(
    "bars",
  );
  // An average has no weeks, and ten years no days.
  expect(
    draft({ measure: "average", groupBy: ["week"] }).query.groupBy,
  ).toBeUndefined();
  expect(
    draft({ range: { last: 10, unit: "year" }, groupBy: ["day"] }).query
      .groupBy,
  ).toBeUndefined();
  // A chart holds eight colours, a table far more.
  expect(draft({ groupBy: ["month", "category"], limit: 50 }).query.limit).toBe(
    7,
  );
  expect(draft({ groupBy: ["category"], limit: 50 }, "table").query.limit).toBe(
    50,
  );
  // Two years can't be put beside the year before.
  expect(
    draft({ range: { last: 2, unit: "year" }, compare: "last-year" }).query
      .compare,
  ).toBeUndefined();
  // What someone else saved stays as they saved it, where it fits.
  expect(draft({ groupBy: ["category", "month"], limit: 3 }, "table")).toEqual({
    name: "",
    show: "table",
    query: {
      measure: "spending",
      range: month,
      groupBy: ["category", "month"],
      limit: 3,
    },
  });
});

const result = (more: Partial<Result>): Result => ({
  kind: "query",
  measure: "spending",
  date: "budget",
  range: { from: "2026-02-10", to: "2026-03-18" },
  groupBy: ["month", "category"],
  total: 1550,
  groups: [
    {
      key: "2026-02",
      label: "2026-02",
      value: 0,
      groups: [{ key: "a", label: "=Food", value: 0 }],
    },
    {
      key: "2026-03",
      label: "2026-03",
      value: 1550,
      groups: [
        { key: "a", label: "=Food", value: 2000 },
        { key: null, label: "Other", value: -450, other: true },
      ],
    },
  ],
  rowsCountTwice: false,
  foreignCount: 0,
  ...more,
});

test("the CSV holds the figures on screen, as numbers", () => {
  expect(toCsv(result({}), "table")).toBe(
    [
      "\uFEFFMonth,Category,Spending",
      "March 2026,Total,15.50",
      "March 2026,'=Food,20.00",
      "March 2026,Other,-4.50",
      "Total,,15.50",
      "",
    ].join("\r\n"),
  );
  // A chart has no totals along the way.
  expect(linesOf(result({}), "bars")).toHaveLength(2);
  expect(
    toCsv(
      result({
        measure: "count",
        groupBy: [],
        groups: [],
        total: 12,
        previousTotal: 3,
        previousRange: { from: "2026-01-04", to: "2026-02-09" },
      }),
      "figure",
    ),
  ).toBe(
    '\uFEFFNumber of transactions,"Number of transactions, 2026-01-04 to 2026-02-09"\r\n12,3\r\n',
  );
});

test("a figure leads to the rows behind it, or nowhere", () => {
  const query: SavedQuery = {
    measure: "spending",
    range: month,
    filters: "not.accounts=x",
  };
  const base = {
    "not.accounts": "x",
    "not.excluded": "1",
    types: "regular",
    date: "budget",
  };
  expect(rowsBehind(result({}), query, ["2026-02", "a"])).toEqual({
    ...base,
    from: "2026-02-10",
    to: "2026-02-28",
    categories: "a",
  });
  expect(
    rowsBehind(result({ groupBy: ["week"] }), query, ["2026-03-16"]),
  ).toEqual({ ...base, from: "2026-03-16", to: "2026-03-18" });
  expect(rowsBehind(result({ groupBy: ["group"] }), query, [null])).toEqual({
    ...base,
    from: "2026-02-10",
    to: "2026-03-18",
    categories: "none",
  });
  // The list can't ask for one merchant exactly, or for no tag.
  expect(
    rowsBehind(result({ groupBy: ["merchant"] }), query, ["Cafe"]),
  ).toBeUndefined();
  expect(
    rowsBehind(result({ groupBy: ["tag"] }), query, [null]),
  ).toBeUndefined();
});

test("a view reads as a sentence and names its file", () => {
  expect(inWords(draft({ groupBy: ["month", "category"] }))).toBe(
    "Spending by month and category, this month",
  );
  expect(
    inWords(
      draft({
        range: { last: 3, unit: "month", until: "last" },
        compare: "last-year",
      }),
    ),
  ).toBe("Spending, last 3 full months, against a year earlier");
  expect(fileName('Food / "drink"', { from: "a", to: "b" })).toBe(
    "Food drink a to b",
  );
});

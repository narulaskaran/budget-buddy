import { expect, test } from "vitest";
import {
  FilterError,
  filterSql,
  filterText,
  parseFilter,
  parseFilterText,
} from "../src/filters.ts";
import { listTransactionsSql } from "../src/transactions.ts";
import { retype } from "../src/typing.ts";
import { setup } from "./helpers.ts";

test("filter text is stable and round-trips", () => {
  const filter = parseFilter({
    search: "cafe",
    from: "2026-01-01",
    to: "2026-03-31",
    accounts: [
      "00000000-0000-7000-8000-000000000002",
      "00000000-0000-7000-8000-000000000001",
    ],
    "not.categories": ["00000000-0000-7000-8000-000000000003"],
    pending: "1",
    uncategorised: false,
  });
  const text = filterText(filter);
  expect(text).toBe(filterText(parseFilterText(text)));
  expect(text.startsWith("accounts=")).toBe(true);
  expect(parseFilterText(text)).toEqual(filter);
});

test("parseFilter accepts its own output with uncategorised null", () => {
  const filter = parseFilter({ categories: [null] });
  expect(filter.categories).toEqual([null]);
  expect(parseFilter(filter)).toEqual(filter);
  expect(parseFilterText(filterText(filter)).categories).toEqual([null]);
});

test("impossible dates, fractional cents and unknown keys are refused", () => {
  expect(() => parseFilter({ from: "2026-02-29" })).toThrow(FilterError);
  expect(() => parseFilter({ minAmount: 1.5 })).toThrow(FilterError);
  expect(() => parseFilter({ colour: "red" })).toThrow(FilterError);
  expect(() => parseFilter({ from: "2026-03-10", to: "2026-03-01" })).toThrow(
    FilterError,
  );
});

test("NOT category keeps uncategorised rows and SQL is parameterised", () => {
  const { db } = setup();
  const account = db
    .prepare("INSERT INTO accounts(kind) VALUES('checking') RETURNING id")
    .pluck()
    .get() as string;
  const group = db
    .prepare("INSERT INTO category_groups(name) VALUES('Food') RETURNING id")
    .pluck()
    .get() as string;
  const groceries = db
    .prepare(
      "INSERT INTO categories(name,group_id) VALUES('Groceries',?) RETURNING id",
    )
    .pluck()
    .get(group) as string;
  const dining = db
    .prepare(
      "INSERT INTO categories(name,group_id) VALUES('Dining',?) RETURNING id",
    )
    .pluck()
    .get(group) as string;
  const insert = db.prepare(
    "INSERT INTO transactions(account_id,date,amount_cents,merchant,category_id,category_source) VALUES(?,?,?,?,?,?)",
  );
  insert.run(account, "2026-03-01", -1000, "Market", groceries, "user");
  insert.run(account, "2026-03-02", -2000, "Cafe", dining, "user");
  insert.run(account, "2026-03-03", -3000, "Unknown", null, "none");
  retype(db);

  const notGroceries = parseFilter({ "not.categories": groceries });
  const sql = filterSql(notGroceries);
  expect(sql.sql).toMatch(/IS NULL OR/);
  expect(sql.sql).not.toMatch(groceries);
  const ids = db
    .prepare(
      `SELECT DISTINCT merchant FROM v_ledger_lines l WHERE ${sql.sql} ORDER BY merchant`,
    )
    .pluck()
    .all(...sql.params);
  expect(ids).toEqual(["Cafe", "Unknown"]);

  const quoted = parseFilter({ search: '" OR 1=1 -- %' });
  const searchSql = filterSql(quoted);
  expect(searchSql.params.join(" ")).not.toMatch(/OR 1=1/);

  const plan = db
    .prepare("EXPLAIN QUERY PLAN " + listTransactionsSql({}, false).sql)
    .all(51) as { detail: string }[];
  expect(plan.map((row) => row.detail).join("\n")).toMatch(
    /recent_transactions/,
  );
});

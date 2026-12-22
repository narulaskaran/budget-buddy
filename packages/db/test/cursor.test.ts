import { expect, test } from "vitest";
import { accountPageSql } from "../src/accounts.ts";
import { afterCursor, decodeCursor, encodeCursor } from "../src/cursor.ts";
import { setup } from "./helpers.ts";

test("account pages seek by id and reject a cursor from another list", () => {
  const store = setup();
  const plan = store.db
    .prepare("EXPLAIN QUERY PLAN " + accountPageSql(true))
    .all("x", 2) as { detail: string }[];
  expect(plan.map((row) => row.detail).join("\n")).toMatch(/SEARCH/i);
  expect(() =>
    decodeCursor(encodeCursor({ key: 1, id: "a" }), "string"),
  ).toThrow("Invalid cursor");
  expect(afterCursor({ key: "2026-01-02", id: "b" }, "date", "desc").sql).toBe(
    " AND date <= ? AND (date < ? OR id > ?)",
  );
  expect(afterCursor({ key: 3, id: "b" }, "position").sql).toBe(
    " AND (position, id) > (?, ?)",
  );
});

// The two speed targets of the rules, with five times the target allowed.
import { randomUUIDv7 } from "node:crypto";
import { expect, test } from "vitest";
import { write } from "../src/database.ts";
import {
  applyHistory,
  applyRules,
  createRule,
  previewRules,
  type RuleDefinition,
} from "../src/rules.ts";
import { retype } from "../src/typing.ts";
import { undoBatch } from "../src/transactions.ts";
import { setup } from "./helpers.ts";

test("50 rules on 100,000 rows preview in time, and 100 new rows cost little", () => {
  const { db } = setup();
  const one = (sql: string, ...args: unknown[]) =>
    db
      .prepare(sql + " RETURNING id")
      .pluck()
      .get(...args) as string;
  const account = one("INSERT INTO accounts(kind) VALUES('checking')");
  const group = one("INSERT INTO category_groups(name) VALUES('Living')");
  const category = one(
    "INSERT INTO categories(name,group_id) VALUES('Food',?)",
    group,
  );
  const tag = one("INSERT INTO tags(name) VALUES('work')");
  const insert = db.prepare(
    "INSERT INTO transactions(id,account_id,date,amount_cents,merchant,description) VALUES(?,?,?,?,?,?)",
  );
  // One busy merchant, many equal amounts, every description different.
  const add = (count: number) =>
    Array.from({ length: count }, (_, i) => {
      const id = randomUUIDv7();
      const merchant = i % 4 === 0 ? "Busy Market" : "merchant " + (i % 997);
      insert.run(
        id,
        account,
        `2026-0${1 + (i % 9)}-15`,
        i % 3 === 0 ? -2500 : -(100 + (i % 5000)),
        merchant,
        `CARD PURCHASE ${i} ${merchant} SPRINGFIELD`,
      );
      return id;
    });
  write(db, () => {
    add(100_000);
    retype(db);
  });
  const conditions: ((i: number) => RuleDefinition["conditions"])[] = [
    (i) => ({ all: [{ field: "merchant", op: "eq", value: "merchant " + i }] }),
    (i) => ({
      all: [{ field: "description", op: "contains", value: `chant ${i} ` }],
    }),
    (i) => ({
      all: [
        {
          field: "description",
          op: "matches",
          value: `^card purchase \\d*${i} `,
        },
      ],
    }),
    (i) => ({
      all: [
        { field: "amount", op: "between", value: { maxCents: 100 + i } },
        { field: "direction", op: "eq", value: "out" },
      ],
    }),
    (i) => ({
      any: [
        { field: "note", op: "contains", value: "trip " + i },
        { field: "type", op: "eq", value: "income" },
      ],
    }),
  ];
  for (let i = 0; i < 50; i++)
    createRule(db, {
      name: "rule " + i,
      conditions: conditions[i % 5]!(i),
      actions:
        i % 2 ? { categoryId: category } : { tags: [tag], note: "note " + i },
    });

  const timed = <T>(fn: () => T): [T, number] => {
    const started = performance.now();
    const value = fn();
    return [value, performance.now() - started];
  };
  const [preview, previewMs] = timed(() => previewRules(db));
  expect(preview.count).toBeGreaterThan(1000);
  const [applied, applyMs] = timed(() => applyHistory(db, preview.token));
  expect(applied.count).toBe(preview.count);
  const [undone, undoMs] = timed(() => undoBatch(db, applied.batch!));
  expect(undone.skipped).toEqual([]);

  let ids: string[] = [];
  let syncMs = 0;
  write(db, () => {
    ids = add(100);
    syncMs = timed(() => applyRules(db, ids))[1];
    retype(db);
  });
  console.log(
    `preview ${previewMs.toFixed(0)} ms, apply ${preview.count} rows ${applyMs.toFixed(0)} ms, undo ${undoMs.toFixed(0)} ms, rules on a 100-row sync ${syncMs.toFixed(1)} ms`,
  );
  expect(previewMs).toBeLessThan(5 * 1000);
  expect(syncMs).toBeLessThan(5 * 20);
}, 240_000);

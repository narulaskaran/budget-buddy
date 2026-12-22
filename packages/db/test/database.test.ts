import { expect, test } from "vitest";
import { randomUUIDv7 } from "node:crypto";
import { setup, seed } from "./helpers.ts";
import { write, durable } from "../src/database.ts";
import { replaceSplits } from "../src/splits.ts";
import { edit, undo } from "../src/audit.ts";
import { search } from "../src/search.ts";
import * as schema from "../src/schema.ts";
import { getTableName } from "drizzle-orm";

test("connection settings, rollback and durable synchronous writes", () => {
  const { db } = setup();
  expect(
    ["journal_mode", "foreign_keys", "busy_timeout"].map((p) =>
      db.pragma(p, { simple: true }),
    ),
  ).toEqual(["wal", 1, 5000]);
  durable(db, () => {
    expect(db.inTransaction).toBe(true);
    expect(db.pragma("synchronous", { simple: true })).toBe(2);
  });
  expect(db.pragma("synchronous", { simple: true })).toBe(1);
  expect(() =>
    write(db, (() => {
      db.exec("INSERT INTO settings DEFAULT VALUES");
      return Promise.resolve();
    }) as () => void),
  ).toThrow("synchronous");
  expect(db.inTransaction).toBe(false);
  expect(db.prepare("SELECT * FROM settings").get()).toBeUndefined();
});
test("constraints, global sync sequence and foreign keys", () => {
  const { db } = setup();
  const id = seed(db)();
  expect(id).toMatch(/^.{14}7/);
  const seq = () =>
    db.prepare("SELECT sync_seq FROM transactions").pluck().get() as number;
  const first = seq();
  db.exec("UPDATE transactions SET reviewed=1");
  expect(seq()).toBeGreaterThan(first);
  db.exec("UPDATE transactions SET deleted_at='today'");
  expect(seq()).toBeGreaterThan(first + 1);
  for (const set of [
    "amount_cents=1.1",
    "amount_cents=-1000000000001",
    "amount_cents=1000000000001",
    "amount_cents='abc'",
    "date='2026-02-29'",
    "date='2024-13-01'",
    "date='nonsense'",
    "date='2026-04-31'",
    "description='changed'",
    "account_id='missing'",
    "id='bad'",
    "category_source='bad'",
    "merchant_source='bad'",
    "pending=2",
    "user_type='expense'",
    "spread_months=5",
  ])
    expect(() => db.exec("UPDATE transactions SET " + set), set).toThrow();
  expect(() => db.exec("DELETE FROM accounts")).toThrow();
  db.exec(
    "INSERT INTO connections(environment) VALUES('mock'),('sandbox'); INSERT INTO provider_transactions(connection_id,provider_id,payload) SELECT id,'same','{}' FROM connections",
  );
  expect(() =>
    db.exec(
      "INSERT INTO provider_transactions(connection_id,provider_id,payload) SELECT id,'same','{}' FROM connections",
    ),
  ).toThrow();
  db.exec(
    "INSERT INTO connection_slots(connection_id,created_at) SELECT id,'now' FROM connections",
  );
  expect(() => db.exec("DELETE FROM connection_slots")).toThrow();
  db.exec(
    "INSERT INTO link_sessions(product,link_state,expires_at) VALUES('transactions','open','later')",
  );
  expect(() =>
    db.exec(
      "INSERT INTO link_sessions(product,link_state,expires_at) VALUES('investments','exchanging','later')",
    ),
  ).toThrow();
  for (const table of Object.values(schema)) {
    const name = getTableName(table);
    if ("syncSeq" in table)
      expect(
        db
          .prepare(
            "SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name IN (?,?)",
          )
          .pluck()
          .get(name + "_insert", name + "_update"),
      ).toBe(2);
    expect(name).not.toMatch(/tokens|intents|key_check/);
  }
});
test("one active transfer on either side, one occurrence per match", () => {
  const { db } = setup(),
    add = seed(db);
  const a = add(),
    b = add(),
    c = add(),
    d = add();
  const pair = db.prepare(
    "INSERT INTO transfer_pairs(out_id,in_id) VALUES(?,?)",
  );
  pair.run(a, b);
  for (const args of [
    [a, c],
    [c, b],
    [c, a],
    [b, c],
    [c, c],
  ])
    expect(() => pair.run(...args)).toThrow();
  pair.run(c, d);
  expect(() =>
    db.prepare("UPDATE transfer_pairs SET in_id=? WHERE out_id=?").run(a, c),
  ).toThrow();
  db.exec("INSERT INTO recurrings(name) VALUES('test')");
  const match = db.prepare(
    "INSERT INTO recurring_occurrences(recurring_id,due_date,amount_cents,matched_transaction_id) SELECT id,'2025-01-31',1234,? FROM recurrings",
  );
  match.run(a);
  expect(() => match.run(a)).toThrow();
});
test("split replacement validates the total and rolls back conflicts", () => {
  const { db } = setup(),
    add = seed(db),
    a = add(),
    b = add();
  const part = {
    id: randomUUIDv7(),
    transactionId: a,
    categoryId: null,
    amountCents: -1234,
  };
  replaceSplits(db, a, [part]);
  replaceSplits(db, b, [{ ...part, id: randomUUIDv7(), transactionId: b }]);
  expect(() => replaceSplits(db, a, [{ ...part, amountCents: -12 }])).toThrow(
    "sum",
  );
  expect(() => replaceSplits(db, b, [{ ...part, transactionId: b }])).toThrow(
    "another",
  );
  expect(
    db
      .prepare(
        "SELECT count(*) FROM transaction_splits WHERE deleted_at IS NULL",
      )
      .pluck()
      .get(),
  ).toBe(2);
});
test("FTS quotes every term and tracks edits, tombstones and deletion", () => {
  const { db } = setup(),
    id = seed(db)();
  for (const q of ["cafe", "CAFÉ", "Sto*", "$12.34", '"café(:-'])
    expect(search(db, q)).toEqual([id]);
  for (const q of [
    "",
    '"*+',
    "NEAR( OR NOT AND )",
    "a:b ^c",
    "\0",
    '""',
    "!".repeat(2000),
  ])
    expect(search(db, q)).toEqual([]);
  db.exec(
    "UPDATE transactions SET merchant='New',notes='fruit',amount_cents=700",
  );
  expect(search(db, "cafe")).toEqual([]);
  expect(search(db, "new fruit 7.00")).toEqual([id]);
  db.exec("UPDATE transactions SET deleted_at='now'");
  expect(search(db, "fruit")).toEqual([]);
  db.exec("UPDATE transactions SET deleted_at=NULL");
  expect(search(db, "fruit")).toEqual([id]);
  db.exec("DELETE FROM transactions");
  expect(search(db, "fruit")).toEqual([]);
});
test("undo protects later fields even after a change back", () => {
  const { db } = setup(),
    rowId = seed(db)(),
    agent = { actor: "agent", actorId: "mock" } as const;
  const change = (field: string, value: string) => ({
    entity: "transactions",
    rowId,
    field,
    value,
  });
  const batch = edit(db, agent, [
    change("notes", "one"),
    change("merchant", "first"),
    change("merchant", "second"),
  ]);
  edit(db, { actor: "rule" }, [change("notes", "two")]);
  edit(db, { actor: "user" }, [change("notes", "one")]);
  expect(() => undo(db, { ...agent, actorId: "other" }, batch)).toThrow();
  undo(db, agent, batch);
  expect(db.prepare("SELECT notes,merchant FROM transactions").get()).toEqual({
    notes: "one",
    merchant: "Café",
  });
  expect(
    db
      .prepare(
        "SELECT actor,before,after FROM audit_log WHERE batch_id=? AND field='notes'",
      )
      .get(batch),
  ).toEqual({ actor: "agent", before: "null", after: '"one"' });
  expect(() =>
    edit(db, agent, [{ ...change("hash", "bad"), entity: "mcp_tokens" }]),
  ).toThrow();
});

test("revision makes cursor compare-and-swap reject stale pages even after a cursor repeats", () => {
  const { db } = setup();
  db.exec(
    "INSERT INTO connections(environment) VALUES('mock'); INSERT INTO sync_cursors(connection_id) SELECT id FROM connections",
  );
  const commit = db.prepare(
    "UPDATE sync_cursors SET cursor=?,revision=revision+1 WHERE cursor IS ? AND revision=?",
  );
  expect(commit.run("next", null, 0).changes).toBe(1);
  expect(commit.run(null, "next", 1).changes).toBe(1);
  expect(commit.run("stale", null, 0).changes).toBe(0);
});
test("calendar months, category references and dated holdings are constrained", () => {
  const { db } = setup();
  db.exec(
    "INSERT INTO category_groups(name) VALUES('mock'); INSERT INTO categories(name,group_id) SELECT 'sample',id FROM category_groups",
  );
  for (const month of ["2026-13", "2026-00", "0000-10", "2026-1", "bad"])
    expect(() =>
      db.prepare("UPDATE categories SET rollover_start_month=?").run(month),
    ).toThrow();
  expect(() => db.exec("DELETE FROM category_groups")).toThrow();
  db.exec(
    "INSERT INTO connections(environment) VALUES('mock'); INSERT INTO accounts(kind) VALUES('investment'); INSERT INTO securities(connection_id,provider_id) SELECT id,'mock' FROM connections",
  );
  const save = db.prepare(
    "INSERT INTO holding_snapshots(account_id,security_id,date,value_cents) SELECT accounts.id,securities.id,?,? FROM accounts,securities",
  );
  save.run("2026-01-01", 100);
  save.run("2026-01-02", 200);
  expect(() => save.run("2026-01-02", 300)).toThrow();
  expect(() => save.run("2026-01-03", 0.1)).toThrow();
});

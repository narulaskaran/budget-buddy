import { expect, test } from "vitest";
import { randomUUIDv7 } from "node:crypto";
import { setup, seed } from "./helpers.ts";
import { open, write, durable } from "../src/database.ts";
import { replaceSplits } from "../src/splits.ts";
import { splitState } from "../src/split-store.ts";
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
      db.exec("UPDATE settings SET budgeting_off=1");
      return Promise.resolve();
    }) as () => void),
  ).toThrow("synchronous");
  expect(db.inTransaction).toBe(false);
  expect(
    db.prepare("SELECT * FROM settings WHERE budgeting_off=1").get(),
  ).toBeUndefined();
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
    "pair_candidate=2",
    "type_reason='guess'",
    "inherits_category=2",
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
    expect(search(db, q).ids).toEqual([id]);
  for (const q of [
    "",
    '"*+',
    "NEAR( OR NOT AND )",
    "a:b ^c",
    "\0",
    '""',
    "!".repeat(2000),
  ])
    expect(search(db, q).ids).toEqual([]);
  db.exec(
    "UPDATE transactions SET merchant='New',notes='fruit',amount_cents=700",
  );
  expect(search(db, "cafe").ids).toEqual([]);
  expect(search(db, "new fruit 7.00").ids).toEqual([id]);
  db.exec("UPDATE transactions SET deleted_at='now'");
  expect(search(db, "fruit").ids).toEqual([]);
  db.exec("UPDATE transactions SET deleted_at=NULL");
  expect(search(db, "fruit").ids).toEqual([id]);
  db.exec("DELETE FROM transactions");
  expect(search(db, "fruit").ids).toEqual([]);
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
test("write reserves the writer immediately", () => {
  const { db } = setup(),
    other = open(db.name);
  try {
    expect(db.pragma("recursive_triggers", { simple: true })).toBe(1);
    other.pragma("busy_timeout=0");
    write(db, () => {
      expect(() => other.exec("BEGIN IMMEDIATE")).toThrow("locked");
    });
  } finally {
    other.close();
  }
});
test("provider mappings, account fields, live uniqueness and singleton", () => {
  const { db } = setup(),
    id = seed(db)();
  db.exec(`INSERT INTO connections(environment,item_id) VALUES('mock','item');
 INSERT INTO connection_slots(connection_id,created_at) SELECT id,'today' FROM connections;
 INSERT INTO provider_transactions(connection_id,provider_id,payload) SELECT id,'p','{}' FROM connections;
 INSERT INTO category_groups(name,emoji,colour,position) VALUES('group','*','red',1);
 INSERT INTO categories(name,emoji,colour,position,group_id) SELECT 'name','+','green',2,id FROM category_groups;
 UPDATE accounts SET name='bank',user_name='user',closed_date='2026-02-28',credit_limit_cents=100,available_balance_cents=50;`);
  const link = db.prepare(
    "INSERT INTO transaction_provider_links(transaction_id,provider_transaction_id) SELECT ?,id FROM provider_transactions",
  );
  link.run(id);
  expect(() => link.run(id)).toThrow();
  db.exec("UPDATE transaction_provider_links SET deleted_at='today'");
  link.run(id);
  for (const [source, keys, field] of [
    ["categories", "category_provider_keys", "category_id"],
    ["category_groups", "group_provider_keys", "group_id"],
  ]) {
    const map = db.prepare(
      `INSERT INTO ${keys}(provider_key,${field}) SELECT ?,id FROM ${source} LIMIT 1`,
    );
    map.run("A");
    map.run("B");
    expect(() => map.run("A")).toThrow();
  }
  for (const sql of [
    "INSERT INTO settings DEFAULT VALUES",
    "INSERT INTO connections(environment,item_id) VALUES('mock','item')",
    "UPDATE connection_slots SET created_at='changed'",
    "UPDATE accounts SET available_balance_cents=0.5",
    "UPDATE accounts SET credit_limit_cents=0.1",
    "UPDATE accounts SET closed_date='2026-02-29'",
  ])
    expect(() => db.exec(sql), sql).toThrow();
  const holding = db.prepare(
    "INSERT INTO holding_snapshots(account_id,date,value_cents,quantity) SELECT id,'2026-01-01',30,? FROM accounts",
  );
  for (const invalid of ["one", "1.2.3", "-", "1e2"])
    expect(() => holding.run(invalid)).toThrow();
  holding.run("-0.25");
  expect(() => holding.run("1")).toThrow();
});
test("amount grouping, recent first and bounded terms", () => {
  const { db } = setup(),
    add = seed(db),
    a = add(),
    b = add();
  const c = add();

  // Reverse the ID order relative to insertion, regardless of UUID randomness.
  const low = "00000000-0000-7000-8000-000000000001";
  db.prepare("UPDATE transactions SET id=? WHERE id=?").run(low, b);
  db.exec(
    "UPDATE transactions SET amount_cents=-123456,notes='one two three four five six seven eight nine ten'",
  );
  db.prepare("UPDATE transactions SET date='2026-01-01' WHERE id=?").run(c);
  for (const q of [
    "$1,234.56",
    "1,234",
    "one two three four five six seven eight nine ten $1,234.56",
  ])
    expect(search(db, q)).toEqual({ ids: [c, low, a], truncated: false });
  expect(
    search(db, "one two three four five six seven eight nine absent").ids,
  ).toEqual([]);
  expect(search(db, "a b c d e f g h i j k l m n o p q").truncated).toBe(true);
  expect(search(db, "x".repeat(1025)).truncated).toBe(true);
  // Repeated words count once, so they can't push a later word off the list.
  expect(search(db, "one ".repeat(16) + "absent")).toEqual({
    ids: [],
    truncated: false,
  });
});
test("undo creations and split sets, skip changed and missing rows", () => {
  const { db } = setup(),
    add = seed(db),
    a = add(),
    b = add(),
    c = add(),
    who = { actor: "user" } as const;
  const tag = randomUUIDv7();
  const batch = edit(db, who, [
    { entity: "tags", rowId: tag, create: { name: "test" } },
    {
      entity: "transaction_tags",
      rowId: randomUUIDv7(),
      create: { transaction_id: a, tag_id: tag },
    },
    {
      entity: "rules",
      rowId: randomUUIDv7(),
      create: { name: "test", priority: 1, conditions: "[]", actions: "[]" },
    },
  ]);
  expect(undo(db, who, batch).skipped).toEqual([]);
  for (const t of ["tags", "transaction_tags", "rules"])
    expect(
      db
        .prepare("SELECT deleted_at FROM " + t)
        .pluck()
        .get(),
    ).toBeTruthy();
  const part = {
    id: randomUUIDv7(),
    transactionId: a,
    categoryId: null,
    amountCents: -1234,
  };
  const initial = replaceSplits(db, a, [part]);
  const split = replaceSplits(db, a, [
    { ...part, amountCents: -1000 },
    { ...part, id: randomUUIDv7(), amountCents: -234 },
  ]);
  expect(undo(db, who, split).skipped).toEqual([]);
  expect(
    db
      .prepare(
        "SELECT amount_cents FROM transaction_splits WHERE deleted_at IS NULL",
      )
      .pluck()
      .all(),
  ).toEqual([-1234]);
  // Undoing newest first keeps working: only the row's counter moved.
  expect(undo(db, who, initial).skipped).toEqual([]);
  expect(splitState(db, a)).toEqual([]);
  const edits = edit(
    db,
    who,
    [a, b, c].map((rowId) => ({
      rowId,
      entity: "transactions",
      field: "notes",
      value: "test",
    })),
  );
  db.prepare("DELETE FROM transactions WHERE id=?").run(b);
  db.prepare("UPDATE transactions SET notes='raw' WHERE id=?").run(c);
  expect(
    undo(db, who, edits)
      .skipped.map((s) => s.reason)
      .sort(),
  ).toEqual(["current value changed", "missing row"]);
  expect(
    db.prepare("SELECT notes FROM transactions WHERE id=?").pluck().get(a),
  ).toBeNull();
});
test("every synced column update advances the clock, including future columns", () => {
  const { db } = setup();
  // Generate minimal fixture rows. References may point forward during this
  // transaction, so roll it back after exercising the triggers.
  db.exec("BEGIN IMMEDIATE; PRAGMA defer_foreign_keys=ON");
  try {
    for (const table of Object.values(schema)) {
      if (!("syncSeq" in table)) continue;
      const name = getTableName(table);
      db.exec(`ALTER TABLE "${name}" ADD COLUMN future_field TEXT`);
      const cols = db.pragma("table_info(" + name + ")") as {
        name: string;
        notnull: number;
        dflt_value: string | null;
      }[];
      if (name !== "settings") {
        const needed = cols
          .filter((c) => c.notnull && c.dflt_value === null)
          .map((c) => c.name);
        const values: Record<string, string> = {
          date: "2026-01-01",
          due_date: "2026-01-01",
          month: "2026-01",
          from_month: "2026-01",
          kind: "cash",
          environment: "mock",
          amount_cents: "1",
          value_cents: "1",
        };
        db.prepare(
          `INSERT INTO "${name}" (${needed.map((n) => '"' + n + '"')}) VALUES(${needed.map(() => "?")})`,
        ).run(...needed.map((n) => values[n] ?? randomUUIDv7()));
      }
      const seq = () =>
        db.prepare(`SELECT sync_seq FROM "${name}"`).pluck().get() as number;
      expect(seq()).toBeGreaterThan(0);
      for (const { name: field } of cols) {
        if (field === "sync_seq") {
          expect(() => db.exec(`UPDATE "${name}" SET sync_seq=0`)).toThrow(
            "sync_seq",
          );
          continue;
        }
        const prev = seq();
        db.exec(`UPDATE "${name}" SET "${field}"="${field}"`);
        expect(seq(), name + "." + field).toBeGreaterThan(prev);
      }
    }
  } finally {
    db.exec("ROLLBACK");
  }
});

test("undo creation uses final batch state and protects later changes and tags in use", () => {
  const { db } = setup(),
    transaction = seed(db)(),
    actor = { actor: "user" } as const;
  const ids = [randomUUIDv7(), randomUUIDv7(), randomUUIDv7()];
  const batch = edit(db, actor, [
    ...ids.map((rowId) => ({
      entity: "tags",
      rowId,
      create: { name: "first" },
    })),
    { entity: "tags", rowId: ids[0], field: "name", value: "second" },
  ]);
  db.prepare("UPDATE tags SET name='later' WHERE id=?").run(ids[1]);
  db.prepare(
    "INSERT INTO transaction_tags(transaction_id,tag_id) VALUES(?,?)",
  ).run(transaction, ids[2]);
  expect(
    undo(db, actor, batch)
      .skipped.map((s) => s.reason)
      .sort(),
  ).toEqual(["changed since creation", "tag still in use"]);
  expect(
    db
      .prepare("SELECT name FROM tags WHERE deleted_at IS NULL ORDER BY name")
      .pluck()
      .all(),
  ).toEqual(["first", "later"]);
});
test("undo keeps a new category, its group or a view that something else uses", () => {
  const { db } = setup();
  const transaction = seed(db)();
  const actor = { actor: "user" } as const;
  const [group, category, view, rule] = [1, 2, 3, 4].map(() => randomUUIDv7());
  const live = (table: string, id: string) =>
    db.prepare(`SELECT deleted_at FROM ${table} WHERE id=?`).pluck().get(id) ===
    null;
  const make = () =>
    edit(db, actor, [
      { entity: "category_groups", rowId: group!, create: { name: "Pets" } },
      {
        entity: "categories",
        rowId: category!,
        create: { name: "Vet", group_id: group! },
      },
      {
        entity: "saved_views",
        rowId: view!,
        create: { name: "Vet bills", filters: "{}" },
      },
      {
        entity: "transactions",
        rowId: transaction,
        field: "category_id",
        value: category!,
      },
      {
        entity: "transactions",
        rowId: transaction,
        field: "category_source",
        value: "user",
      },
    ]);
  const made = make();
  const later = edit(db, actor, [
    {
      entity: "rules",
      rowId: rule!,
      create: {
        name: "Vet",
        priority: 1,
        conditions: "[]",
        actions: JSON.stringify({ categoryId: category }),
      },
    },
  ]);
  const { skipped, batch } = undo(db, actor, made);
  expect(skipped.map((s) => [s.entity, s.reason]).sort()).toEqual([
    ["categories", "still in use"],
    ["category_groups", "still in use"],
  ]);
  expect(live("categories", category!)).toBe(true);
  expect(live("category_groups", group!)).toBe(true);
  expect(live("saved_views", view!)).toBe(false);
  expect(
    db
      .prepare("SELECT category_id FROM transactions WHERE id=?")
      .pluck()
      .get(transaction),
  ).toBeNull();
  // With nothing else using them, one undo takes back all of it.
  expect(undo(db, actor, batch).skipped).toEqual([]);
  expect(undo(db, actor, later).skipped).toEqual([]);
  expect(undo(db, actor, made).skipped).toEqual([]);
  expect(live("categories", category!)).toBe(false);
  expect(live("category_groups", group!)).toBe(false);
  expect(live("saved_views", view!)).toBe(false);
});
test("undo skips a re-added tag and remade pair without losing independent edits", () => {
  const { db } = setup(),
    add = seed(db),
    a = add(),
    b = add(),
    actor = { actor: "user" } as const;
  db.exec("INSERT INTO tags(name) VALUES('test')");
  const tag = db
    .prepare(
      "INSERT INTO transaction_tags(transaction_id,tag_id) SELECT ?,id FROM tags RETURNING id",
    )
    .pluck()
    .get(a) as string;
  const pair = db
    .prepare(
      "INSERT INTO transfer_pairs(out_id,in_id) VALUES(?,?) RETURNING id",
    )
    .pluck()
    .get(a, b) as string;
  const batch = edit(db, actor, [
    { entity: "transactions", rowId: a, field: "notes", value: "new" },
    {
      entity: "transaction_tags",
      rowId: tag,
      field: "deleted_at",
      value: "now",
    },
    {
      entity: "transfer_pairs",
      rowId: pair,
      field: "deleted_at",
      value: "now",
    },
  ]);
  db.prepare(
    "INSERT INTO transaction_tags(transaction_id,tag_id) SELECT ?,id FROM tags",
  ).run(a);
  db.prepare("INSERT INTO transfer_pairs(out_id,in_id) VALUES(?,?)").run(b, a);
  expect(
    undo(db, actor, batch)
      .skipped.map((s) => s.rowId)
      .sort(),
  ).toEqual([tag, pair].sort());
  expect(
    db.prepare("SELECT notes FROM transactions WHERE id=?").pluck().get(a),
  ).toBeNull();
});
test("undo splits compares live state even without a later audit entry", () => {
  const { db } = setup(),
    id = seed(db)();
  const batch = replaceSplits(db, id, [
    {
      id: randomUUIDv7(),
      transactionId: id,
      categoryId: null,
      amountCents: -1234,
    },
  ]);
  db.exec("UPDATE transaction_splits SET excluded=1");
  expect(undo(db, { actor: "user" }, batch).skipped).toHaveLength(1);
  expect(
    db
      .prepare(
        "SELECT excluded FROM transaction_splits WHERE deleted_at IS NULL",
      )
      .pluck()
      .get(),
  ).toBe(1);
});

test("long searches return the same ordered page when newest rows fill it or need older hits", () => {
  const { db } = setup(),
    add = seed(db);
  const ids = Array.from({ length: 105 }, () => add()).sort();
  const query = "one two three four five six seven eight nine ten";
  db.prepare("UPDATE transactions SET notes=?").run(query);
  expect(search(db, query).ids).toEqual(ids.slice(0, 100));
  db.prepare("UPDATE transactions SET notes=NULL WHERE id=?").run(ids[0]);
  expect(search(db, query).ids).toEqual(ids.slice(1, 101));
});

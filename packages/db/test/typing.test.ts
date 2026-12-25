// What saving the typing promises: the user's choices stay, nothing is written
// twice, edits and undo re-type, and nothing derived is logged.
import assert from "node:assert/strict";
import { randomUUIDv7 } from "node:crypto";
import { test } from "vitest";
import { edit, undo } from "../src/audit.ts";
import { write, type Db } from "../src/database.ts";
import { filterSql, transactionFilterSql } from "../src/filters.ts";
import { unansweredTotals } from "../src/ledger.ts";
import { migrations, start } from "../src/storage.ts";
import { retype } from "../src/typing.ts";
import { asToday, paths, setup } from "./helpers.ts";
import { insert, snapshot } from "./ledger-helpers.ts";

const user = { actor: "user" } as const;

function fixture(db: Db) {
  const account = (kind: string) => {
    const id = randomUUIDv7();
    insert(db, "accounts", { id, kind });
    return id;
  };
  const checking = account("checking");
  const savings = account("savings");
  const add = (
    amount_cents: number,
    extra: Record<string, string | number | null> = {},
  ) => {
    const id = randomUUIDv7();
    insert(db, "transactions", {
      id,
      account_id: checking,
      date: "2026-03-05",
      merchant: "Maple Market",
      amount_cents,
      ...extra,
    });
    return id;
  };
  const get = (id: string) =>
    db.prepare("SELECT * FROM transactions WHERE id=?").get(id) as Record<
      string,
      unknown
    >;
  const pairs = () =>
    db
      .prepare(
        "SELECT out_id,in_id,derived FROM transfer_pairs WHERE deleted_at IS NULL",
      )
      .all() as { out_id: string; in_id: string; derived: number }[];
  const out = (cents = 5000, extra = {}) =>
    add(-cents, { plaid_primary: "TRANSFER_OUT", ...extra });
  const into = (cents = 5000, extra = {}) =>
    add(cents, {
      account_id: savings,
      plaid_primary: "TRANSFER_IN",
      ...extra,
    });
  return { checking, savings, add, get, pairs, out, into };
}

test("typing is saved in the caller's transaction and rolls back with it", () => {
  const { db } = setup();
  const f = fixture(db);
  const a = f.out();
  retype(db);
  assert.throws(() =>
    write(db, () => {
      f.into();
      retype(db);
      assert.equal(f.get(a).type_reason, "transfer-pair");
      throw Error("stop");
    }),
  );
  assert.equal(f.get(a).type_reason, "unpaired-transfer");
  assert.deepEqual(f.pairs(), []);
});

test("a change a month later leaves a pair alone whose inflow came first", () => {
  const { db } = setup();
  const f = fixture(db);
  // The cut-off is 30 days before the change, between the two sides.
  const out = f.out(5000, { date: "2026-03-05" });
  const into = f.into(5000, { date: "2026-03-03" });
  retype(db);
  f.out(5000, { date: "2026-04-04" });
  retype(db);
  assert.deepEqual(f.pairs(), [{ out_id: out, in_id: into, derived: 1 }]);
  assert.equal(retype(db, { full: true }).written, 0);
});

test("running twice writes nothing, and unrelated rows keep their sync_seq", () => {
  const { db } = setup();
  const f = fixture(db);
  const out = f.out();
  f.into();
  const other = f.add(-100, { date: "2026-01-01" });
  retype(db);
  const before = snapshot(db);
  assert.deepEqual(retype(db), { full: false, written: 0 });
  assert.equal(retype(db, { full: true }).written, 0);
  // Writing back the same values is no change at all.
  db.prepare("UPDATE transactions SET amount_cents=amount_cents").run();
  db.prepare("UPDATE accounts SET kind=kind").run();
  db.prepare("UPDATE categories SET excluded=excluded").run();
  assert.equal(
    db.prepare("SELECT count(*) FROM typing_queue").pluck().get(),
    0,
  );
  const seq = f.get(other).sync_seq;
  db.prepare("UPDATE transactions SET merchant='Fern' WHERE id=?").run(out);
  assert.equal(retype(db).written, 0);
  assert.equal(f.get(other).sync_seq, seq);
  assert.equal(before.pairs.length, 1);
});

test("a user's type, category and reviewed answer are never overwritten", () => {
  const { db } = setup();
  const f = fixture(db);
  insert(db, "category_groups", { id: randomUUIDv7(), name: "g" });
  const group = db.prepare("SELECT id FROM category_groups").pluck().get();
  const category = randomUUIDv7();
  insert(db, "categories", {
    id: category,
    name: "c",
    group_id: group as string,
  });
  // Answered "spending": an equal transfer arriving later must not take it.
  const spent = f.out(5000, { user_type: "regular", reviewed: 1 });
  // Answered "own account": it keeps the answer and gains its partner.
  const moved = f.out(7000, { user_type: "transfer", reviewed: 1 });
  const purchase = f.add(-900, { category_id: category });
  const refund = f.add(900, { category_source: "user", reviewed: 1 });
  retype(db);
  const a = f.into(5000);
  const b = f.into(7000);
  retype(db);
  assert.deepEqual(f.pairs(), [{ out_id: moved, in_id: b, derived: 1 }]);
  assert.equal(f.get(spent).type, "regular");
  assert.equal(f.get(spent).type_reason, "user");
  assert.equal(f.get(moved).type_reason, "user");
  assert.equal(f.get(a).type_reason, "unpaired-transfer");
  assert.deepEqual(
    [spent, moved, refund].map((id) => f.get(id).reviewed),
    [1, 1, 1],
  );
  assert.equal(f.get(refund).refund_of, purchase);
  assert.equal(f.get(refund).category_id, null);
  assert.equal(f.get(refund).inherits_category, 0);
  assert.equal(f.get(spent).user_type, "regular");
});

test("an unpaired transfer leaves the total when the transaction is excluded or answered", () => {
  const { db } = setup();
  const f = fixture(db);
  const rent = f.out(150000);
  f.into(2000);
  retype(db);
  assert.deepEqual(unansweredTotals(db), { outCents: 150000, inCents: 2000 });
  edit(db, user, [
    { entity: "transactions", rowId: rent, field: "excluded", value: 1 },
  ]);
  assert.deepEqual(unansweredTotals(db), { outCents: 0, inCents: 2000 });
});

test("the unanswered filter finds what the total counts, marked reviewed or not", () => {
  const { db } = setup();
  const f = fixture(db);
  const rent = f.out(150000);
  const left = f.out(70000);
  const own = f.out(30000);
  retype(db);
  const set = (rowId: string, field: string, value: number | string) =>
    edit(db, user, [{ entity: "transactions", rowId, field, value }]);
  set(rent, "reviewed", 1);
  set(left, "excluded", 1);
  set(own, "user_type", "transfer");
  retype(db);
  const found = (filter: object) => {
    const rows = transactionFilterSql(filter);
    const lines = filterSql(filter);
    const a = db
      .prepare(`SELECT t.id FROM transactions t WHERE ${rows.sql} ORDER BY 1`)
      .pluck()
      .all(...rows.params);
    const b = db
      .prepare(
        `SELECT l.transaction_id FROM v_ledger_lines l WHERE ${lines.sql} ORDER BY 1`,
      )
      .pluck()
      .all(...lines.params);
    assert.deepEqual(a, b);
    return a;
  };
  assert.deepEqual(unansweredTotals(db), { outCents: 150000, inCents: 0 });
  assert.deepEqual(found({ unanswered: true }), [rent]);
  assert.deepEqual(found({ notUnanswered: true }), [left, own].sort());
});

test("edits and undo re-type, and only the user's fields are logged", () => {
  const { db } = setup();
  const f = fixture(db);
  const out = f.out();
  const into = f.into();
  retype(db);
  const batch = edit(db, user, [
    {
      entity: "transactions",
      rowId: out,
      field: "user_type",
      value: "regular",
    },
  ]);
  assert.deepEqual(f.pairs(), []);
  assert.equal(f.get(into).type_reason, "unpaired-transfer");
  assert.deepEqual(undo(db, user, batch).skipped, []);
  assert.equal(f.get(into).type_reason, "transfer-pair");
  assert.equal(f.get(out).type, "transfer");
  assert.equal(f.pairs().length, 1);
  assert.deepEqual(
    db
      .prepare("SELECT DISTINCT entity||'.'||field FROM audit_log")
      .pluck()
      .all(),
    ["transactions.user_type"],
  );
});

test.each([
  ["transactions", "type"],
  ["transactions", "type_reason"],
  ["transactions", "refund_of"],
  ["transactions", "needs_review"],
  ["transactions", "inherits_category"],
  ["transactions", "inherited_category_id"],
  ["transactions", "inherited_excluded"],
  ["transactions", "pair_candidate"],
  ["transfer_pairs", "derived"],
])("%s.%s is derived and cannot be edited", (entity, field) => {
  const { db } = setup();
  assert.throws(
    () =>
      edit(db, user, [{ entity, rowId: randomUUIDv7(), field, value: null }]),
    /Unknown audit field/,
  );
});

test("a linked pair cannot be created as a derived one", () => {
  const { db } = setup();
  const f = fixture(db);
  const create = { out_id: f.add(-1), in_id: f.add(2), derived: 1 };
  assert.throws(
    () =>
      edit(db, user, [
        { entity: "transfer_pairs", rowId: randomUUIDv7(), create },
      ]),
    /Unknown creation field/,
  );
});

test("a pair someone linked stays, types both sides, and undo restores the rest", () => {
  const { db } = setup();
  const f = fixture(db);
  // Too far apart and unequal for typing ever to pair them.
  const out = f.add(-5000);
  const into = f.add(4000, { account_id: f.savings, date: "2026-04-20" });
  const near = f.into(6000);
  retype(db);
  const batch = edit(db, user, [
    {
      entity: "transfer_pairs",
      rowId: randomUUIDv7(),
      create: { out_id: out, in_id: into },
    },
  ]);
  assert.equal(f.get(out).type_reason, "transfer-pair");
  assert.equal(f.get(into).type_reason, "transfer-pair");
  assert.deepEqual(f.pairs(), [{ out_id: out, in_id: into, derived: 0 }]);
  // While one side is gone the other shows as it would alone, and the link waits.
  db.prepare("UPDATE transactions SET deleted_at='x' WHERE id=?").run(into);
  retype(db);
  assert.equal(f.get(out).type_reason, "default");
  assert.equal(f.get(near).type_reason, "unpaired-transfer");
  assert.equal(f.pairs().length, 1);
  db.prepare("UPDATE transactions SET deleted_at=NULL WHERE id=?").run(into);
  retype(db);
  assert.equal(f.get(out).type_reason, "transfer-pair");
  undo(db, user, batch);
  assert.equal(f.get(out).type_reason, "default");
  assert.equal(f.get(into).type_reason, "default");
});

test("undoing an unlink brings the link back although both sides found partners", () => {
  const { db } = setup();
  const f = fixture(db);
  const out = f.out(5000);
  const into = f.into(5100);
  const link = randomUUIDv7();
  edit(db, user, [
    {
      entity: "transfer_pairs",
      rowId: link,
      create: { out_id: out, in_id: into },
    },
  ]);
  const batch = edit(db, user, [
    {
      entity: "transfer_pairs",
      rowId: link,
      field: "deleted_at",
      value: new Date().toISOString(),
    },
  ]);
  const otherIn = f.into(5000);
  const otherOut = f.out(5100);
  retype(db);
  assert.equal(f.pairs().filter((p) => p.derived).length, 2);
  undo(db, user, batch);
  assert.deepEqual(f.pairs(), [{ out_id: out, in_id: into, derived: 0 }]);
  for (const id of [otherIn, otherOut])
    assert.equal(f.get(id).type_reason, "unpaired-transfer");
  assert.equal(retype(db, { full: true }).written, 0);
});

test("an upgrade types the rows already there", () => {
  const p = paths();
  const old = start(p, migrations().slice(0, 2));
  const f = fixture(old.db);
  const out = f.out();
  f.into();
  old.close();
  const store = start(p);
  try {
    assert.equal(
      store.db
        .prepare("SELECT type_reason FROM transactions WHERE id=?")
        .pluck()
        .get(out),
      "transfer-pair",
    );
    assert.equal(
      store.db.prepare("SELECT count(*) FROM typing_queue").pluck().get(),
      0,
    );
  } finally {
    store.close();
  }
});

test("starting also types what a stopped writer left queued", () => {
  const p = paths();
  const first = start(p);
  const id = fixture(first.db).out();
  first.close();
  const second = start(p);
  try {
    assert.equal(
      second.db
        .prepare("SELECT type FROM transactions WHERE id=?")
        .pluck()
        .get(id),
      "transfer",
    );
  } finally {
    second.close();
  }
});

test("a very large batch of changes types everything", () => {
  const { db } = setup();
  const f = fixture(db);
  retype(db);
  write(db, () => {
    for (let i = 0; i < 5001; i += 1) f.add(-100 - i);
  });
  assert.equal(retype(db).full, true);
  f.add(-1);
  assert.equal(retype(db).full, false);
});

test("saving many transfer pairs stays cheap as the table grows", () => {
  const { db } = setup();
  const f = fixture(db);
  const ids: string[] = [];
  for (let i = 0; i < 4000; i += 1) ids.push(f.add(-1), f.add(1));
  const insert = db.prepare(
    "INSERT INTO transfer_pairs(out_id,in_id,derived) VALUES(?,?,1)",
  );
  const time = (from: number, to: number) => {
    const before = performance.now();
    db.transaction(() => {
      for (let i = from; i < to; i += 1) insert.run(ids[i * 2], ids[i * 2 + 1]);
    })();
    return performance.now() - before;
  };
  const first = time(0, 2000);
  const second = time(2000, 4000);
  assert.ok(
    second < first * 3 + 50,
    `pair inserts slowed from ${first.toFixed(1)} ms to ${second.toFixed(1)} ms`,
  );
});

test("a refund stored further back keeps what it took", () => {
  const { db } = setup();
  const f = fixture(db);
  const purchase = f.add(-1000, { date: "2026-01-01" });
  const early = f.add(700, { date: "2026-01-02" });
  retype(db);
  // Only the later refund changes: 300 is all that is left.
  const late = f.add(400, { date: "2026-03-01" });
  retype(db);
  assert.equal(f.get(early).refund_of, purchase);
  assert.equal(f.get(late).refund_of, null);
  db.prepare("UPDATE transactions SET amount_cents=300 WHERE id=?").run(late);
  retype(db);
  assert.equal(f.get(late).refund_of, purchase);
});

test("pairing stops at 5 days, and a change re-pairs only that amount's run", () => {
  const { db } = setup();
  const f = fixture(db);
  const nearOut = f.out(5000, { date: "2026-03-01" });
  const nearIn = f.into(5000, { date: "2026-03-06" });
  const farOut = f.out(5000, { date: "2026-03-20" });
  const farIn = f.into(5000, { date: "2026-03-26" });
  const otherOut = f.out(2500, { date: "2026-03-01" });
  const otherIn = f.into(2500, { date: "2026-03-02" });
  retype(db);
  assert.deepEqual(
    f
      .pairs()
      .map((p) => [p.out_id, p.in_id])
      .sort(),
    [
      [nearOut, nearIn],
      [otherOut, otherIn],
    ].sort(),
  );
  assert.equal(f.get(farOut).type_reason, "unpaired-transfer");
  assert.equal(f.get(farIn).type_reason, "unpaired-transfer");
  const farSeq = f.get(farOut).sync_seq;
  const otherSeq = f.get(otherOut).sync_seq;
  db.prepare("UPDATE transactions SET date='2026-03-07' WHERE id=?").run(
    nearIn,
  );
  retype(db);
  assert.equal(f.get(nearOut).type_reason, "unpaired-transfer");
  assert.equal(f.get(nearIn).type_reason, "unpaired-transfer");
  assert.equal(f.get(farOut).sync_seq, farSeq);
  assert.equal(f.get(otherOut).sync_seq, otherSeq);
  assert.deepEqual(f.pairs(), [
    { out_id: otherOut, in_id: otherIn, derived: 1 },
  ]);
});

test("a refund more than 90 days later does not match, and 90 days does", () => {
  const { db } = setup();
  const f = fixture(db);
  const purchase = f.add(-1000, { date: "2026-01-01" });
  const inside = f.add(400, { date: "2026-04-01" });
  const outside = f.add(400, { date: "2026-04-02" });
  retype(db);
  assert.equal(f.get(inside).refund_of, purchase);
  assert.equal(f.get(outside).refund_of, null);
});

test("changing a purchase rewrites later refunds and leaves earlier ones", () => {
  const { db } = setup();
  const f = fixture(db);
  const first = f.add(-1000, { date: "2026-01-01" });
  const early = f.add(1000, { date: "2026-01-02" });
  const second = f.add(-1000, { date: "2026-02-01" });
  const late = f.add(400, { date: "2026-02-02" });
  retype(db);
  assert.equal(f.get(early).refund_of, first);
  assert.equal(f.get(late).refund_of, second);
  const earlySeq = f.get(early).sync_seq;
  db.prepare("UPDATE transactions SET amount_cents=-300 WHERE id=?").run(
    second,
  );
  retype(db);
  assert.equal(f.get(early).refund_of, first);
  assert.equal(f.get(early).sync_seq, earlySeq);
  assert.equal(f.get(late).refund_of, null);
});

test("reviewing a row asks typing for nothing unless a question was open", () => {
  const { db } = setup();
  const f = fixture(db);
  const plain = f.add(-100);
  const asked = f.add(-200, { pending_ask: 1 });
  const suggested = f.add(-300);
  insert(db, "ai_suggestions", {
    id: randomUUIDv7(),
    transaction_id: suggested,
  });
  retype(db);
  const review = (id: string) => {
    db.prepare("UPDATE transactions SET reviewed=1 WHERE id=?").run(id);
    return db.prepare("SELECT count(*) FROM typing_queue").pluck().get();
  };
  assert.equal(review(plain), 0);
  for (const id of [asked, suggested]) {
    assert.equal(f.get(id).needs_review, 1);
    assert.equal(review(id), 2);
    retype(db);
    assert.equal(f.get(id).needs_review, 0);
  }
  assert.equal(f.get(asked).pending_ask, 0);
});

test("a row knows whether it is split, whatever happens to its splits", () => {
  const { db } = setup();
  const f = fixture(db);
  const [a, b] = [f.add(-1000), f.add(-1000)];
  const split = db.prepare("SELECT has_splits FROM transactions WHERE id=?");
  const is = (left: number, right: number) =>
    assert.deepEqual(
      [a, b].map((id) => split.pluck().get(id)),
      [left, right],
    );
  const ids = [randomUUIDv7(), randomUUIDv7()];
  for (const id of ids)
    insert(db, "transaction_splits", {
      id,
      transaction_id: a,
      amount_cents: -500,
    });
  is(1, 0);
  const run = (sql: string, id: string) =>
    db.prepare(`${sql} WHERE id=?`).run(id);
  const gone = "UPDATE transaction_splits SET deleted_at='x'";
  run(gone, ids[0]!);
  is(1, 0);
  run(gone, ids[1]!);
  is(0, 0);
  run("UPDATE transaction_splits SET deleted_at=NULL", ids[1]!);
  is(1, 0);
  db.prepare("UPDATE transaction_splits SET transaction_id=?").run(b);
  is(0, 1);
  run("DELETE FROM transaction_splits", ids[1]!);
  is(0, 0);
});

test("an upgrade finds the rows already split and changes nothing else", () => {
  const p = paths();
  const old = start(p, migrations().slice(0, 10));
  const f = fixture(old.db);
  const [whole, parts] = [f.add(-1000), f.add(-1000)];
  insert(old.db, "transaction_splits", {
    id: randomUUIDv7(),
    transaction_id: parts,
    amount_cents: -1000,
  });
  asToday(old.db, () => retype(old.db));
  const before = [whole, parts].map(f.get);
  old.close();
  const store = start(p);
  try {
    const now = store.db.prepare("SELECT * FROM transactions WHERE id=?");
    assert.deepEqual(
      [whole, parts].map((id) => now.get(id)),
      before.map((row, i) => ({ ...row, has_splits: i, bank_note: null })),
    );
  } finally {
    store.close();
  }
});

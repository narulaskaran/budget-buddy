// Scheduled charges: a charge somebody knows is coming counts as expected,
// is matched to what the bank shows, and is missed when nothing comes.
import assert from "node:assert/strict";
import { test } from "vitest";
import { afterSync } from "../src/after-sync.ts";
import { overview } from "../src/analytics.ts";
import { addByHand, monthRecurring } from "../src/recurring.ts";
import {
  reconcileScheduled,
  listScheduled,
  storedScheduled,
} from "../src/scheduled.ts";
import {
  ScheduledError,
  cancelScheduled,
  getScheduled,
  reconcileWith,
  scheduleCharge,
  updateScheduled,
} from "../src/scheduled-edits.ts";
import { summarizeMonth } from "../src/summary.ts";
import { listTransactions, undoBatch } from "../src/transactions.ts";
import { retype } from "../src/typing.ts";
import { setup } from "./helpers.ts";
import { insert } from "./ledger-helpers.ts";

type Db = ReturnType<typeof setup>["db"];
const user = { actor: "user" } as const;
const TODAY = "2026-12-23";

function account(db: Db) {
  return db
    .prepare(
      "INSERT INTO accounts(kind,name) VALUES('checking','Household') RETURNING id",
    )
    .pluck()
    .get() as string;
}

function category(db: Db, name: string) {
  const group = db
    .prepare("INSERT INTO category_groups(name) VALUES('Home') RETURNING id")
    .pluck()
    .get() as string;
  return db
    .prepare("INSERT INTO categories(name,group_id) VALUES(?,?) RETURNING id")
    .pluck()
    .get(name, group) as string;
}

function charge(
  db: Db,
  acct: string,
  date: string,
  cents: number,
  merchant: string,
  extra: Record<string, string | number | null> = {},
) {
  const id = db.prepare("SELECT uuid7()").pluck().get() as string;
  insert(db, "transactions", {
    id,
    account_id: acct,
    date,
    amount_cents: cents,
    merchant,
    description: merchant,
    ...extra,
  });
  return id;
}

const coned = (extra: object = {}) => ({
  merchant: "ConEd",
  amountCents: 13_452,
  dueDate: "2026-12-28",
  ...extra,
});

test("a scheduled charge is expected: it takes from what is left this month", () => {
  const { db } = setup();
  const before = summarizeMonth(db, { asOf: TODAY });
  const { charge: c, already } = scheduleCharge(db, coned(), user, TODAY);
  assert.equal(already, false);
  assert.equal(c.state, "expected");
  assert.equal(c.amountCents, -13_452);
  const after = summarizeMonth(db, { asOf: TODAY });
  assert.equal(
    after.recurringExpectedCents - before.recurringExpectedCents,
    13_452,
  );
  assert.equal(after.billsCents - before.billsCents, 13_452);
  const month = monthRecurring(db, "2026-12", TODAY);
  assert.equal(month.stillToComeCents, -13_452);
  assert.equal(month.scheduled.length, 1);
});

test("it counts in its category's budget, like a bill to come", () => {
  const { db } = setup();
  const power = category(db, "Utilities");
  db.prepare(
    "INSERT INTO budget_baselines(category_id,from_month,amount_cents) VALUES(?,?,?)",
  ).run(power, "2026-01", 20_000);
  scheduleCharge(db, coned({ categoryId: power }), user, TODAY);
  const row = summarizeMonth(db, { asOf: TODAY }).categories.find(
    (c) => c.categoryId === power,
  )!;
  assert.equal(row.expectedCents, 13_452);
  assert.equal(row.netSpendCents, 0);
});

test("the real charge is matched and counted as paid, not twice", () => {
  const { db } = setup();
  const acct = account(db);
  scheduleCharge(db, coned(), user, TODAY);
  const tx = charge(db, acct, "2026-12-28", -13_452, "CON EDISON CO OF NY");
  afterSync(
    db,
    { transactionIds: [tx], merchants: ["CON EDISON CO OF NY"] },
    "2026-12-29",
  );
  const [c] = listScheduled(db, "2026-12-29");
  assert.equal(c!.state, "matched");
  assert.equal(c!.matched?.transactionId, tx);
  const month = summarizeMonth(db, { asOf: "2026-12-29" });
  assert.equal(month.recurringExpectedCents, 0);
  // It is a bill's payment, so the pace curve leaves it out like any bill.
  assert.equal(month.recurringPaidCents, 13_452);
  assert.equal(month.nonRecurringSpendCents, 0);
  assert.equal(
    db.prepare("SELECT type FROM transactions WHERE id=?").pluck().get(tx),
    "regular",
  );
});

test("a charge that comes a little off the announced amount is still matched", () => {
  const { db } = setup();
  const acct = account(db);
  scheduleCharge(db, coned(), user, TODAY);
  const tx = charge(db, acct, "2026-12-30", -13_500, "ConEd");
  reconcileScheduled(db);
  assert.equal(listScheduled(db, "2026-12-31")[0]!.matched?.transactionId, tx);
});

test("another merchant's charge, or a very different amount, is not matched", () => {
  const { db } = setup();
  const acct = account(db);
  scheduleCharge(db, coned(), user, TODAY);
  charge(db, acct, "2026-12-28", -13_452, "Corner Grocery");
  charge(db, acct, "2026-12-28", -20_000, "ConEd");
  charge(db, acct, "2027-03-10", -13_452, "ConEd");
  reconcileScheduled(db);
  const [c] = listScheduled(db, "2026-12-29");
  assert.equal(c!.state, "expected");
  assert.equal(c!.matched, null);
  // A person can still be offered both, best first.
  assert.deepEqual(
    c!.possible.map((p) => [p.merchant, p.why]),
    [
      ["Corner Grocery", "same-amount"],
      ["ConEd", "same-merchant"],
    ],
  );
});

test("one transaction settles one charge, the closer one", () => {
  const { db } = setup();
  const acct = account(db);
  scheduleCharge(db, coned({ dueDate: "2026-12-26" }), user, TODAY);
  scheduleCharge(
    db,
    { ...coned({ dueDate: "2027-01-24" }), amountCents: 13_452 },
    user,
    TODAY,
  );
  const tx = charge(db, acct, "2027-01-25", -13_452, "ConEd");
  reconcileScheduled(db);
  const [first, second] = listScheduled(db, "2027-01-26");
  assert.equal(first!.matched, null);
  assert.equal(second!.matched?.transactionId, tx);
});

test("a charge that never comes is missed once its grace has passed", () => {
  const { db } = setup();
  scheduleCharge(db, coned(), user, TODAY);
  const state = (today: string) => listScheduled(db, today)[0]!.state;
  assert.equal(state("2026-12-28"), "expected");
  assert.equal(state("2026-12-31"), "expected");
  assert.equal(state("2027-01-01"), "missed");
  const page = overview(db, "2027-01-01");
  assert.deepEqual(
    page.missedCharges.map((m) => [m.merchant, m.amountCents, m.daysLate]),
    [["ConEd", -13_452, 4]],
  );
  // And once it shows up, late, the alert goes.
  const acct = account(db);
  charge(db, acct, "2027-01-04", -13_452, "ConEd");
  reconcileScheduled(db);
  assert.deepEqual(overview(db, "2027-01-05").missedCharges, []);
});

test("a missed charge still counts as expected this month, and the next", () => {
  const { db } = setup();
  scheduleCharge(db, coned({ dueDate: "2026-12-28" }), user, TODAY);
  assert.equal(
    summarizeMonth(db, { asOf: "2027-01-10", month: "2027-01" })
      .recurringExpectedCents,
    13_452,
  );
  assert.equal(
    summarizeMonth(db, { asOf: "2027-02-10", month: "2027-02" })
      .recurringExpectedCents,
    0,
  );
  // But it stays in the alert until somebody deals with it.
  assert.equal(overview(db, "2027-02-10").missedCharges.length, 1);
});

test("the same charge sent twice is one; a changed one is refused, not doubled", () => {
  const { db } = setup();
  const first = scheduleCharge(db, coned(), user, TODAY);
  const again = scheduleCharge(db, coned(), user, TODAY);
  assert.equal(again.already, true);
  assert.equal(again.charge.id, first.charge.id);
  assert.equal(again.batch, null);
  assert.throws(
    () => scheduleCharge(db, coned({ amountCents: 15_000 }), user, TODAY),
    (e) =>
      e instanceof ScheduledError &&
      e.status === 409 &&
      e.id === first.charge.id,
  );
  assert.equal(listScheduled(db, TODAY).length, 1);
  // The next month's bill is a different charge.
  scheduleCharge(db, coned({ dueDate: "2027-01-27" }), user, TODAY);
  assert.equal(listScheduled(db, TODAY).length, 2);
});

test("bad input is refused with a reason, and nothing is written", () => {
  const { db } = setup();
  const bad = (input: object, status: number) =>
    assert.throws(
      () => scheduleCharge(db, coned(input), user, TODAY),
      (e) => e instanceof ScheduledError && e.status === status,
    );
  bad({ amountCents: 0 }, 400);
  bad({ amountCents: -500 }, 400);
  bad({ amountCents: 12.5 }, 400);
  bad({ dueDate: "2026-02-30" }, 400);
  bad({ dueDate: "2026-12-01" }, 400);
  bad({ dueDate: "2028-01-01" }, 400);
  bad({ merchant: "  " }, 400);
  bad({ merchant: "--" }, 400);
  bad({ categoryId: "01900000-0000-7000-8000-000000000000" }, 404);
  bad({ accountId: "01900000-0000-7000-8000-000000000000" }, 404);
  assert.equal(listScheduled(db, TODAY).length, 0);
  assert.equal(db.prepare("SELECT count(*) FROM audit_log").pluck().get(), 0);
});

test("a bill's estimate gives way to the charge scheduled for it", () => {
  const { db } = setup();
  addByHand(
    db,
    {
      name: "Con Edison",
      amountCents: -11_000,
      interval: "monthly",
      nextDate: "2026-12-20",
    },
    "2026-12-01",
  );
  const bill = db.prepare("SELECT id FROM recurrings").pluck().get() as string;
  const bills = (today: string) =>
    summarizeMonth(db, { asOf: today }).recurringExpectedCents;
  // Today the bill's own estimate is what is expected.
  assert.equal(bills("2026-12-19"), 11_000);
  const { charge: c } = scheduleCharge(
    db,
    {
      merchant: "ConEd",
      amountCents: 13_452,
      dueDate: "2026-12-28",
      recurringId: bill,
    },
    user,
    "2026-12-19",
  );
  // Only the scheduled amount is expected: not that and the estimate.
  assert.equal(bills("2026-12-19"), 13_452);
  assert.equal(c.billName, "Con Edison");
  assert.equal(
    monthRecurring(db, "2026-12", "2026-12-19").stillToComeCents,
    -13_452,
  );
  assert.deepEqual(
    monthRecurring(db, "2026-12", "2026-12-19").upcoming.map((o) => o.name),
    [],
  );
  // The bank's charge settles the scheduled one, and the estimate stays quiet.
  const acct = account(db);
  const tx = charge(db, acct, "2026-12-28", -13_452, "Con Edison");
  afterSync(
    db,
    { transactionIds: [tx], merchants: ["Con Edison"] },
    "2026-12-29",
  );
  assert.equal(listScheduled(db, "2026-12-29")[0]!.matched?.transactionId, tx);
  assert.equal(bills("2026-12-29"), 0);
  assert.deepEqual(monthRecurring(db, "2026-12", "2026-12-29").overdue, []);
  assert.equal(
    db
      .prepare(
        "SELECT count(*) FROM recurring_occurrences WHERE matched_transaction_id=?",
      )
      .pluck()
      .get(tx),
    0,
  );
  // Taking the charge back (before it hit) brings the estimate back.
  void c;
});

test("a bill with the same name is found without being named", () => {
  const { db } = setup();
  addByHand(
    db,
    {
      name: "Con Edison",
      amountCents: -11_000,
      interval: "monthly",
      nextDate: "2026-12-20",
    },
    "2026-12-01",
  );
  const { charge: c } = scheduleCharge(
    db,
    { merchant: "CON EDISON", amountCents: 13_452, dueDate: "2026-12-28" },
    user,
    "2026-12-19",
  );
  assert.equal(c.billName, "Con Edison");
  const other = scheduleCharge(
    db,
    { merchant: "Water Board", amountCents: 4_000, dueDate: "2026-12-28" },
    user,
    "2026-12-19",
  );
  assert.equal(other.charge.recurringId, null);
});

test("cancelling a charge brings its bill's estimate back", () => {
  const { db } = setup();
  addByHand(
    db,
    {
      name: "Con Edison",
      amountCents: -11_000,
      interval: "monthly",
      nextDate: "2026-12-20",
    },
    "2026-12-01",
  );
  const { charge: c } = scheduleCharge(
    db,
    { merchant: "Con Edison", amountCents: 13_452, dueDate: "2026-12-28" },
    user,
    "2026-12-19",
  );
  const expected = () =>
    summarizeMonth(db, { asOf: "2026-12-19" }).recurringExpectedCents;
  assert.equal(expected(), 13_452);
  cancelScheduled(db, c.id, user, "2026-12-19");
  assert.equal(expected(), 11_000);
  assert.equal(listScheduled(db, "2026-12-19").length, 0);
  assert.equal(
    listScheduled(db, "2026-12-19", { states: ["cancelled"] }).length,
    1,
  );
  // Nothing is missed for a charge that was taken back.
  assert.deepEqual(overview(db, "2027-02-01").missedCharges, []);
});

test("a person says which transaction it was, whatever the bank called it", () => {
  const { db } = setup();
  const acct = account(db);
  const { charge: c } = scheduleCharge(db, coned(), user, TODAY);
  const tx = charge(db, acct, "2026-12-29", -14_000, "Utility Payment 4471");
  reconcileScheduled(db);
  assert.equal(listScheduled(db, "2026-12-30")[0]!.state, "expected");
  const done = reconcileWith(db, c.id, tx, user, "2026-12-30");
  assert.equal(done.charge.state, "matched");
  assert.equal(done.charge.matched?.amountCents, -14_000);
  // Now it is what the bank took, not what was announced.
  const month = summarizeMonth(db, { asOf: "2026-12-30" });
  assert.equal(month.recurringExpectedCents, 0);
  assert.equal(month.recurringPaidCents, 14_000);
  // Matching it again is no change.
  assert.equal(reconcileWith(db, c.id, tx, user, "2026-12-30").batch, null);
});

test("a transaction another charge holds, or money coming in, cannot be matched", () => {
  const { db } = setup();
  const acct = account(db);
  const a = scheduleCharge(db, coned(), user, TODAY).charge;
  const b = scheduleCharge(
    db,
    coned({ merchant: "Water Board", amountCents: 4_000 }),
    user,
    TODAY,
  ).charge;
  const tx = charge(db, acct, "2026-12-28", -13_452, "ConEd");
  const refund = charge(db, acct, "2026-12-28", 4_000, "Water Board");
  reconcileScheduled(db);
  assert.throws(
    () => reconcileWith(db, b.id, tx, user, TODAY),
    (e) => e instanceof ScheduledError && e.status === 409 && e.id === a.id,
  );
  assert.throws(
    () => reconcileWith(db, b.id, refund, user, TODAY),
    (e) => e instanceof ScheduledError && e.status === 400,
  );
  assert.throws(
    () =>
      reconcileWith(
        db,
        b.id,
        "01900000-0000-7000-8000-000000000000",
        user,
        TODAY,
      ),
    (e) => e instanceof ScheduledError && e.status === 404,
  );
});

test("a matched charge cannot be cancelled or have its amount changed", () => {
  const { db } = setup();
  const acct = account(db);
  const { charge: c } = scheduleCharge(db, coned(), user, TODAY);
  charge(db, acct, "2026-12-28", -13_452, "ConEd");
  reconcileScheduled(db);
  assert.throws(
    () => cancelScheduled(db, c.id, user, TODAY),
    (e) => e instanceof ScheduledError && e.status === 409,
  );
  assert.throws(
    () => updateScheduled(db, c.id, { amountCents: 1 }, user, TODAY),
    (e) => e instanceof ScheduledError && e.status === 409,
  );
  // Its note can.
  const noted = updateScheduled(db, c.id, { note: "Dec bill" }, user, TODAY);
  assert.equal(noted.charge.note, "Dec bill");
});

test("changing the amount or date of a charge not yet matched", () => {
  const { db } = setup();
  const { charge: c } = scheduleCharge(db, coned(), user, TODAY);
  const moved = updateScheduled(
    db,
    c.id,
    { amountCents: 15_000, dueDate: "2027-01-03" },
    user,
    TODAY,
  );
  assert.equal(moved.charge.amountCents, -15_000);
  assert.equal(moved.charge.dueDate, "2027-01-03");
  assert.equal(
    updateScheduled(db, c.id, { amountCents: 15_000 }, user, TODAY).batch,
    null,
  );
  // The new date puts it in January's budget, not December's.
  assert.equal(summarizeMonth(db, { asOf: TODAY }).recurringExpectedCents, 0);
  assert.equal(
    summarizeMonth(db, { asOf: TODAY, month: "2027-01" })
      .recurringExpectedCents,
    15_000,
  );
});

test("every change is logged, and undo takes it back", () => {
  const { db } = setup();
  const { charge: c, batch } = scheduleCharge(db, coned(), user, TODAY);
  const entries = db
    .prepare("SELECT entity FROM audit_log WHERE batch_id=?")
    .pluck()
    .all(batch) as string[];
  assert.ok(entries.length > 0);
  assert.ok(entries.every((e) => e === "scheduled_charges"));
  undoBatch(db, batch!, user, TODAY);
  assert.equal(listScheduled(db, TODAY).length, 0);
  assert.equal(summarizeMonth(db, { asOf: TODAY }).recurringExpectedCents, 0);
  void c;
});

test("a match whose transaction goes away is let go, and found again", () => {
  const { db } = setup();
  const acct = account(db);
  scheduleCharge(db, coned(), user, TODAY);
  const pending = charge(db, acct, "2026-12-28", -13_452, "ConEd", {
    pending: 1,
  });
  reconcileScheduled(db);
  assert.equal(storedScheduled(db)[0]!.matched_transaction_id, pending);
  assert.equal(listScheduled(db, "2026-12-29")[0]!.matched, null);
  assert.equal(
    summarizeMonth(db, { asOf: "2026-12-29" }).recurringExpectedCents,
    13_452,
  );
  // The bank replaces it with the posted one.
  const posted = charge(db, acct, "2026-12-29", -13_452, "ConEd", {
    pending_transaction_id: pending,
  });
  reconcileScheduled(db);
  retype(db);
  assert.equal(
    listScheduled(db, "2026-12-30")[0]!.matched?.transactionId,
    posted,
  );
  // If the posted one is voided, the pending one shows again, as it does in the ledger.
  db.prepare("UPDATE transactions SET voided=1 WHERE id=?").run(posted);
  reconcileScheduled(db);
  assert.equal(storedScheduled(db)[0]!.matched_transaction_id, pending);
  assert.equal(listScheduled(db, "2026-12-30")[0]!.matched, null);
  assert.equal(
    summarizeMonth(db, { asOf: "2026-12-30" }).recurringExpectedCents,
    13_452,
  );
  // With neither, nothing is matched and the charge is expected again.
  db.prepare("UPDATE transactions SET voided=1 WHERE id=?").run(pending);
  reconcileScheduled(db);
  assert.equal(listScheduled(db, "2026-12-30")[0]!.matched, null);
  assert.equal(
    summarizeMonth(db, { asOf: "2026-12-30" }).recurringExpectedCents,
    13_452,
  );
});

test("matching is the same when run again", () => {
  const { db } = setup();
  const acct = account(db);
  scheduleCharge(db, coned(), user, TODAY);
  charge(db, acct, "2026-12-28", -13_452, "ConEd");
  assert.equal(reconcileScheduled(db), 1);
  assert.equal(reconcileScheduled(db), 0);
});

test("a charge counts only for the account it names", () => {
  const { db } = setup();
  const checking = account(db);
  const card = db
    .prepare(
      "INSERT INTO accounts(kind,name) VALUES('credit','Card') RETURNING id",
    )
    .pluck()
    .get() as string;
  scheduleCharge(db, coned({ accountId: card }), user, TODAY);
  charge(db, checking, "2026-12-28", -13_452, "ConEd");
  reconcileScheduled(db);
  assert.equal(listScheduled(db, "2026-12-29")[0]!.matched, null);
  const onCard = charge(db, card, "2026-12-28", -13_452, "ConEd");
  reconcileScheduled(db);
  assert.equal(
    listScheduled(db, "2026-12-29")[0]!.matched?.transactionId,
    onCard,
  );
});

const refused = (status: number) => (e: unknown) =>
  e instanceof ScheduledError && e.status === status;

test("the limits on a date, an amount and the words are exact", () => {
  const { db } = setup();
  const ok = (input: object) =>
    scheduleCharge(
      db,
      coned({ merchant: `M${Math.random()}`, ...input }),
      user,
      TODAY,
    );
  const no = (input: object) =>
    assert.throws(
      () => scheduleCharge(db, coned(input), user, TODAY),
      refused(400),
    );
  // Fourteen days back may still be announced late; fifteen is too far.
  ok({ dueDate: "2026-12-09" });
  no({ dueDate: "2026-12-08" });
  // A year and a day ahead is the furthest.
  ok({ dueDate: "2027-12-24" });
  no({ dueDate: "2027-12-25" });
  ok({ amountCents: 1 });
  ok({ amountCents: 1_000_000_000_000 });
  no({ amountCents: 1_000_000_000_001 });
  ok({ merchant: "x".repeat(200) });
  no({ merchant: "x".repeat(201) });
  ok({ note: "n".repeat(1000) });
  no({ note: "n".repeat(1001) });
  assert.equal(
    scheduleCharge(db, coned({ merchant: "Okay Co", note: "   " }), user, TODAY)
      .charge.note,
    null,
  );
});

test("a changed charge is refused a week either side, and fine beyond it", () => {
  const { db } = setup();
  scheduleCharge(db, coned({ dueDate: "2026-12-28" }), user, TODAY);
  assert.throws(
    () =>
      scheduleCharge(
        db,
        coned({ dueDate: "2027-01-04", amountCents: 100 }),
        user,
        TODAY,
      ),
    refused(409),
  );
  scheduleCharge(
    db,
    coned({ dueDate: "2027-01-05", amountCents: 100 }),
    user,
    TODAY,
  );
  assert.equal(listScheduled(db, TODAY).length, 2);
});

test("a bill that is not there, or a charge that is not, is a 404", () => {
  const { db } = setup();
  const nobody = "01900000-0000-7000-8000-000000000000";
  assert.throws(
    () => scheduleCharge(db, coned({ recurringId: nobody }), user, TODAY),
    refused(404),
  );
  assert.throws(() => getScheduled(db, nobody, TODAY), refused(404));
  assert.throws(
    () => updateScheduled(db, nobody, { note: "a" }, user, TODAY),
    refused(404),
  );
  assert.throws(() => cancelScheduled(db, nobody, user, TODAY), refused(404));
  assert.throws(
    () => reconcileWith(db, nobody, nobody, user, TODAY),
    refused(404),
  );
});

test("taking a charge back says so once, and a taken-back one cannot be changed", () => {
  const { db } = setup();
  const { charge: c } = scheduleCharge(db, coned(), user, TODAY);
  const first = cancelScheduled(db, c.id, user, TODAY);
  assert.equal(first.already, false);
  assert.equal(first.charge.state, "cancelled");
  assert.notEqual(first.batch, null);
  const again = cancelScheduled(db, c.id, user, TODAY);
  assert.equal(again.already, true);
  assert.equal(again.batch, null);
  assert.throws(
    () => updateScheduled(db, c.id, { note: "a" }, user, TODAY),
    refused(409),
  );
  assert.throws(() => reconcileWith(db, c.id, c.id, user, TODAY), refused(409));
});

test("a change says what it changed, and nothing when it changes nothing", () => {
  const { db } = setup();
  const acct = account(db);
  const cat = category(db, "Utilities");
  const { charge: c } = scheduleCharge(db, coned(), user, TODAY);
  const same = (patch: object) => updateScheduled(db, c.id, patch, user, TODAY);
  // The same value again is no change.
  for (const patch of [
    { merchant: "ConEd" },
    { amountCents: 13_452 },
    { dueDate: "2026-12-28" },
    { accountId: null },
    { categoryId: null },
    { note: null },
  ]) {
    const r = same(patch);
    assert.equal(r.already, true, JSON.stringify(patch));
    assert.equal(r.batch, null);
  }
  // A new value is.
  const r = same({
    merchant: "Con Ed",
    accountId: acct,
    categoryId: cat,
    note: "Dec",
  });
  assert.equal(r.already, false);
  assert.equal(r.charge.merchant, "Con Ed");
  assert.equal(r.charge.accountId, acct);
  assert.equal(r.charge.categoryId, cat);
  assert.equal(r.charge.note, "Dec");
  assert.equal(
    same({ accountId: acct, categoryId: cat, note: "Dec" }).batch,
    null,
  );
  const cleared = same({ accountId: null, categoryId: null, note: null });
  assert.equal(cleared.charge.accountId, null);
  assert.equal(cleared.charge.categoryId, null);
  assert.equal(cleared.charge.note, null);
});

test("a matched charge refuses any change to what it was", () => {
  const { db } = setup();
  const acct = account(db);
  const { charge: c } = scheduleCharge(db, coned(), user, TODAY);
  charge(db, acct, "2026-12-28", -13_452, "ConEd");
  reconcileScheduled(db);
  for (const patch of [
    { merchant: "Other Co" },
    { dueDate: "2026-12-29" },
    { accountId: acct },
  ])
    assert.throws(
      () => updateScheduled(db, c.id, patch, user, TODAY),
      refused(409),
      JSON.stringify(patch),
    );
});

test("saying which transaction it was: once, with a log, and not for nothing or zero", () => {
  const { db } = setup();
  const acct = account(db);
  const { charge: c } = scheduleCharge(db, coned(), user, TODAY);
  const odd = charge(db, acct, "2026-12-30", -9_999, "Electric Co");
  const zero = charge(db, acct, "2026-12-30", 0, "ConEd");
  assert.throws(() => reconcileWith(db, c.id, zero, user, TODAY), refused(400));
  const done = reconcileWith(db, c.id, odd, user, TODAY);
  assert.equal(done.already, false);
  assert.notEqual(done.batch, null);
  assert.equal(done.charge.state, "matched");
  const again = reconcileWith(db, c.id, odd, user, TODAY);
  assert.equal(again.already, true);
  assert.equal(again.batch, null);
});

test("a payment of the charge's own bill is taken over, another bill's is not", () => {
  const { db } = setup();
  const acct = account(db);
  const bill = (name: string) => {
    addByHand(
      db,
      {
        name,
        amountCents: -11_000,
        interval: "monthly",
        nextDate: "2026-12-20",
      },
      "2026-12-01",
    );
    return db
      .prepare("SELECT id FROM recurrings WHERE name=?")
      .pluck()
      .get(name) as string;
  };
  const edison = bill("Con Edison");
  const water = bill("Water Board");
  const { charge: c } = scheduleCharge(
    db,
    coned({ merchant: "Con Edison" }),
    user,
    TODAY,
  );
  assert.equal(c.recurringId, edison);
  const tx = charge(db, acct, "2026-12-28", -13_452, "Mystery");
  const occurrence = (billId: string) =>
    db
      .prepare(
        "UPDATE recurring_occurrences SET matched_transaction_id=? WHERE id=(SELECT id FROM recurring_occurrences WHERE recurring_id=? ORDER BY due_date LIMIT 1)",
      )
      .run(tx, billId);
  occurrence(water);
  assert.throws(() => reconcileWith(db, c.id, tx, user, TODAY), refused(409));
  db.prepare(
    "UPDATE recurring_occurrences SET matched_transaction_id=NULL",
  ).run();
  occurrence(edison);
  assert.equal(
    reconcileWith(db, c.id, tx, user, TODAY).charge.state,
    "matched",
  );
  assert.equal(
    db
      .prepare(
        "SELECT count(*) FROM recurring_occurrences WHERE matched_transaction_id=?",
      )
      .pluck()
      .get(tx),
    0,
  );
});

test("letting go of a match is counted, and a limit and a state filter are honored", () => {
  const { db } = setup();
  const acct = account(db);
  scheduleCharge(db, coned(), user, TODAY);
  const tx = charge(db, acct, "2026-12-28", -13_452, "ConEd");
  assert.equal(reconcileScheduled(db), 1);
  db.prepare("UPDATE transactions SET voided=1 WHERE id=?").run(tx);
  assert.equal(reconcileScheduled(db), 1);
  assert.equal(reconcileScheduled(db), 0);
  for (const day of ["2027-02-01", "2027-03-01", "2027-04-01"])
    scheduleCharge(
      db,
      coned({ merchant: "Gas Co", dueDate: day }),
      user,
      TODAY,
    );
  assert.equal(listScheduled(db, TODAY).length, 4);
  assert.deepEqual(
    listScheduled(db, TODAY, { limit: 2 }).map((c) => c.dueDate),
    ["2026-12-28", "2027-02-01"],
  );
  assert.equal(listScheduled(db, TODAY, { states: ["missed"] }).length, 0);
});

test("possible matches are found for every open charge, not only the first", () => {
  const { db } = setup();
  const acct = account(db);
  scheduleCharge(db, coned({ dueDate: "2026-12-20" }), user, "2026-12-20");
  scheduleCharge(
    db,
    coned({ merchant: "Gas Co", amountCents: 7_000, dueDate: "2027-02-20" }),
    user,
    "2026-12-20",
  );
  // The bank calls the second something else, five days late and well past the first's window.
  const odd = charge(db, acct, "2027-02-25", -7_000, "Utility Autopay");
  const found = listScheduled(db, "2027-03-10").flatMap((c) =>
    c.possible.map((p) => p.transactionId),
  );
  assert.deepEqual(found, [odd]);
});

test("the transaction list marks one that settled a scheduled charge as recurring", () => {
  const { db } = setup();
  const acct = account(db);
  scheduleCharge(db, coned(), user, TODAY);
  const paid = charge(db, acct, "2026-12-28", -13_452, "ConEd");
  const other = charge(db, acct, "2026-12-28", -500, "Corner Shop");
  reconcileScheduled(db);
  retype(db);
  const { items } = listTransactions(db, {}, { limit: 10 });
  const flag = (id: string) => items.find((t) => t.id === id)?.recurring;
  assert.equal(flag(paid), true);
  assert.equal(flag(other), false);
});

test("a bank line that only moved money for Venmo settles nothing", () => {
  const { db } = setup();
  const acct = account(db);
  const { charge: c } = scheduleCharge(
    db,
    coned({ merchant: "Venmo" }),
    user,
    TODAY,
  );
  const line = charge(db, acct, "2026-12-28", -13_452, "Venmo");
  assert.equal(reconcileScheduled(db), 1);
  // The email arrives later and says that the line was only the transfer.
  const payment = db
    .prepare(
      `INSERT INTO venmo_payments(message_id,kind,amount_cents,source,at,date)
       VALUES('m1','paid',13452,'bank','2026-12-28T00:00:00Z','2026-12-28') RETURNING id`,
    )
    .pluck()
    .get();
  db.prepare(
    "INSERT INTO venmo_matches(transaction_id,payment_id) VALUES(?,?)",
  ).run(line, payment);
  assert.equal(reconcileScheduled(db), 1);
  const [now] = listScheduled(db, TODAY);
  assert.equal(now!.matched, null);
  assert.deepEqual(now!.possible, []);
  assert.throws(() => reconcileWith(db, c.id, line, user, TODAY), refused(400));
});

test("a change cannot make a second one of a charge already scheduled", () => {
  const { db } = setup();
  const first = scheduleCharge(db, coned(), user, TODAY).charge;
  const second = scheduleCharge(
    db,
    coned({ dueDate: "2027-01-12" }),
    user,
    TODAY,
  ).charge;
  const other = scheduleCharge(
    db,
    coned({ merchant: "Water Board" }),
    user,
    TODAY,
  ).charge;
  assert.throws(
    () =>
      updateScheduled(db, second.id, { dueDate: "2026-12-28" }, user, TODAY),
    (e) => refused(409)(e) && (e as ScheduledError).id === first.id,
  );
  assert.throws(
    () => updateScheduled(db, other.id, { merchant: "ConEd" }, user, TODAY),
    refused(409),
  );
  // Moving it a little is no second one of itself.
  updateScheduled(db, first.id, { dueDate: "2026-12-29" }, user, TODAY);
});

test("a new name takes the charge from the bill the old one found, not from a named one", () => {
  const { db } = setup();
  for (const [name, amountCents] of [
    ["ConEd", -11_000],
    ["Water Board", -4_000],
  ] as const)
    addByHand(
      db,
      { name, amountCents, interval: "monthly", nextDate: "2026-12-28" },
      "2026-12-01",
    );
  const id = (name: string) =>
    db
      .prepare("SELECT id FROM recurrings WHERE name=?")
      .pluck()
      .get(name) as string;
  const { charge: c } = scheduleCharge(db, coned(), user, TODAY);
  assert.equal(c.recurringId, id("ConEd"));
  const rename = (to: string, chargeId = c.id) =>
    updateScheduled(db, chargeId, { merchant: to }, user, TODAY);
  assert.equal(rename("Gas Co").charge.recurringId, null);
  // Both bills are expected again, beside the charge.
  assert.equal(
    summarizeMonth(db, { asOf: TODAY }).recurringExpectedCents,
    13_452 + 11_000 + 4_000,
  );
  assert.equal(rename("Water Board").charge.recurringId, id("Water Board"));
  const named = scheduleCharge(
    db,
    coned({ merchant: "Mystery Co", recurringId: id("ConEd") }),
    user,
    TODAY,
  ).charge;
  assert.equal(rename("Riddle Co", named.id).charge.recurringId, id("ConEd"));
});

test("undoing a change lets go of the match it made, but not of a chosen one", () => {
  const { db } = setup();
  const acct = account(db);
  const { charge: c } = scheduleCharge(
    db,
    coned({ amountCents: 5_000 }),
    user,
    TODAY,
  );
  const tx = charge(db, acct, "2026-12-28", -13_452, "ConEd");
  const changed = updateScheduled(
    db,
    c.id,
    { amountCents: 13_452 },
    user,
    TODAY,
  );
  assert.equal(changed.charge.state, "matched");
  undoBatch(db, changed.batch!, user, TODAY);
  const [back] = listScheduled(db, TODAY);
  assert.equal(back!.amountCents, -5_000);
  assert.equal(back!.state, "expected");
  assert.equal(
    summarizeMonth(db, { asOf: TODAY }).recurringExpectedCents,
    5_000,
  );
  reconcileWith(db, c.id, tx, user, TODAY);
  const noted = updateScheduled(db, c.id, { note: "odd" }, user, TODAY);
  undoBatch(db, noted.batch!, user, TODAY);
  assert.equal(listScheduled(db, TODAY)[0]!.matched?.transactionId, tx);
});

test("a charge that turns out to be a transfer has arrived, and is no spending", () => {
  const { db } = setup();
  const acct = account(db);
  scheduleCharge(db, coned(), user, TODAY);
  charge(db, acct, "2026-12-28", -13_452, "ConEd", { user_type: "transfer" });
  reconcileScheduled(db);
  retype(db);
  const later = "2027-01-05";
  assert.equal(listScheduled(db, later)[0]!.state, "matched");
  const s = summarizeMonth(db, { asOf: later, month: "2026-12" });
  assert.equal(s.recurringExpectedCents, 0);
  assert.equal(s.recurringPaidCents, 0);
});

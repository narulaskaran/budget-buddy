// Recurring bills as derived data: the failures that two reviews confirmed.
import { summarizeMonth } from "../src/summary.ts";
import assert from "node:assert/strict";
import { test } from "vitest";
import { addMonths, dueOn, weekday, addDays } from "@budget-buddy/domain";
import { setup } from "./helpers.ts";
import {
  addFromTransaction,
  confirmRecurring,
  detectAfterSync,
  detectAll,
  dismissRecurring,
  getRecurring,
  listRecurrings,
  stopRecurring,
  updateRecurring,
  yearlyTotals,
} from "../src/recurring.ts";
import { write, type Db } from "../src/database.ts";
import { retype } from "../src/typing.ts";
import { undo } from "../src/audit.ts";
import { postedHistory } from "../../connectors/src/mock/ledger.ts";

type Row = {
  date: string;
  amount: number;
  merchant: string;
  primary?: string;
  detailed?: string;
};

function store() {
  const { db } = setup();
  const account = db
    .prepare(
      "INSERT INTO accounts(kind,name) VALUES('checking','Household') RETURNING id",
    )
    .pluck()
    .get() as string;
  let count = 0;
  const add = (row: Row) => {
    const id = `00000000-0000-7000-8000-${String(++count).padStart(12, "0")}`;
    db.prepare(
      `INSERT INTO transactions(id,account_id,date,amount_cents,merchant,description,plaid_primary,plaid_detailed)
       VALUES(?,?,?,?,?,?,?,?)`,
    ).run(
      id,
      account,
      row.date,
      row.amount,
      row.merchant,
      row.merchant,
      row.primary ?? null,
      row.detailed ?? null,
    );
    return id;
  };
  return { db, add };
}

const monthly = (
  merchant: string,
  amount: number,
  day: number,
  count: number,
  extra: Partial<Row> = {},
): Row[] =>
  Array.from({ length: count }, (_, i) => ({
    date: dueOn(addMonths("2026-01", i), day),
    amount,
    merchant,
    primary: "RENT_AND_UTILITIES",
    detailed: "RENT_AND_UTILITIES_RENT",
    ...extra,
  }));

const friday = (date: string) =>
  weekday(date) === 6
    ? addDays(date, -1)
    : weekday(date) === 0
      ? addDays(date, -2)
      : date;

const pay = (days: [number, number], count: number, move = friday): Row[] =>
  Array.from({ length: count }, (_, i) =>
    days.map((day) => ({
      date: move(dueOn(addMonths("2026-01", i), day)),
      amount: 2_000_00,
      merchant: `Pay ${days.join("+")}`,
      primary: "INCOME",
      detailed: "INCOME_WAGES",
    })),
  ).flat();

const bills = (db: Db, today: string) =>
  listRecurrings(db, { limit: 100 }, today).items;

const matched = (db: Db) =>
  db
    .prepare(
      `SELECT r.merchant, o.due_date, o.matched_transaction_id FROM recurring_occurrences o
       JOIN recurrings r ON r.id=o.recurring_id
       WHERE o.deleted_at IS NULL AND o.matched_transaction_id IS NOT NULL
       ORDER BY 1, 2, 3`,
    )
    .all();

const shape = (db: Db, today: string) => ({
  bills: bills(db, today)
    .map((b) =>
      [
        b.merchant,
        b.interval,
        b.amountCents,
        b.decision,
        b.anchorDay,
        b.anchorDay2,
        b.yearlyCostCents,
        b.nextDate,
      ].join(" "),
    )
    .sort(),
  totals: [
    yearlyTotals(db, today).totalCents,
    yearlyTotals(db, today).incomeCents,
  ],
  matches: matched(db),
});

test("a sync of one merchant leaves the other bills' matches alone", () => {
  const { db, add } = store();
  [
    ...monthly("Apartment Rent", -150_000, 1, 3),
    ...monthly("NetCo", -72_00, 7, 3),
  ].forEach(add);
  detectAll(db, "2026-03-20");
  const before = matched(db);
  assert.equal(before.length, 6);
  write(db, () => detectAfterSync(db, ["NetCo"], "2026-03-20"));
  assert.deepEqual(matched(db), before);
});

test("pay on the 15th and the last day stays in its month", () => {
  for (const move of [(d: string) => d, friday]) {
    const { db, add } = store();
    pay([15, 31], 12, move).forEach(add);
    detectAll(db, "2026-12-31");
    const [bill] = bills(db, "2026-12-31");
    assert.deepEqual([bill?.anchorDay, bill?.anchorDay2], [15, 31]);
    for (const row of matched(db) as {
      due_date: string;
      matched_transaction_id: string;
    }[]) {
      const date = db
        .prepare("SELECT date FROM transactions WHERE id=?")
        .pluck()
        .get(row.matched_transaction_id) as string;
      assert.equal(row.due_date.slice(0, 7), date.slice(0, 7));
    }
    assert.equal(matched(db).length, 24);
  }
});

test("an interval edited without a date keeps its phase through detection", () => {
  const { db, add } = store();
  monthly("Quarterly Tax", -300_00, 15, 3).forEach(add);
  detectAll(db, "2026-03-20");
  const id = bills(db, "2026-03-20")[0]!.id;
  updateRecurring(db, id, { interval: "quarterly" }, "2026-03-20");
  assert.equal(getRecurring(db, id, "2026-03-20")!.nextDate, "2026-06-15");
  const dates = () =>
    getRecurring(db, id, "2026-03-20")!.occurrences.map((o) => o.dueDate);
  const before = dates();
  detectAll(db, "2026-03-20");
  assert.deepEqual(
    bills(db, "2026-03-20").map((b) => b.id),
    [id],
  );
  assert.deepEqual(dates(), before);
});

test("undoing a confirm leaves a plain suggestion", () => {
  const { db, add } = store();
  monthly("City Magazine", -12_00, 10, 2, {
    primary: "GENERAL_SERVICES",
    detailed: "GENERAL_SERVICES_OTHER",
  }).forEach(add);
  detectAll(db, "2026-02-20");
  const [bill] = bills(db, "2026-02-20");
  assert.equal(bill?.decision, "suggested");
  confirmRecurring(db, bill!.id, "2026-02-20");
  assert.equal(matched(db).length, 2);
  const batch = db
    .prepare("SELECT id FROM audit_batches ORDER BY rowid DESC LIMIT 1")
    .pluck()
    .get() as string;
  undo(db, { actor: "user" }, batch, "2026-02-20");
  assert.equal(bills(db, "2026-02-20")[0]?.decision, "suggested");
  assert.deepEqual(matched(db), []);
  assert.equal(
    db
      .prepare(
        "SELECT count(*) FROM transactions WHERE type_reason='recurring'",
      )
      .pluck()
      .get(),
    0,
  );
  detectAll(db, "2026-02-20");
  assert.equal(bills(db, "2026-02-20")[0]?.decision, "suggested");
});

test("undoing an added bill brings the detected one back", () => {
  const { db, add } = store();
  const ids = monthly("Apartment Rent", -150_000, 1, 3).map(add);
  detectAll(db, "2026-03-20");
  const added = addFromTransaction(db, ids[2]!, "2026-03-20")!;
  assert.deepEqual(
    bills(db, "2026-03-20").map((b) => b.id),
    [added.id],
  );
  const batch = db
    .prepare(
      "SELECT batch_id FROM audit_log WHERE row_id=? AND field='$created'",
    )
    .pluck()
    .get(added.id) as string;
  undo(db, { actor: "user" }, batch, "2026-03-20");
  const [back] = bills(db, "2026-03-20");
  assert.equal(bills(db, "2026-03-20").length, 1);
  assert.notEqual(back!.id, added.id);
  assert.equal(matched(db).length, 3);
});

test("syncing month by month ends where one run over everything does", () => {
  const seasonal = [65, 80, 120, 235, 200, 90, 70, 65, 150, 110, 80, 200].map(
    (dollars, i) => ({
      date: friday(dueOn(addMonths("2026-01", i), 5)),
      amount: -dollars * 100,
      merchant: "Seasonal Power",
      primary: "RENT_AND_UTILITIES",
      detailed: "RENT_AND_UTILITIES_GAS_AND_ELECTRICITY",
    }),
  );
  const household: Row[] = postedHistory(7, "2026-01-01", "2026-12-22").map(
    (entry) => ({
      date: entry.date,
      amount: entry.cents,
      merchant: entry.merchant,
      primary: entry.category.split("/")[0],
      detailed: entry.category.replace("/", "_"),
    }),
  );
  const rows = [
    ...household,
    ...seasonal,
    ...pay([1, 15], 12),
    // Two monthly bills 14 days apart must not leave a biweekly ghost.
    ...monthly("Two Plans", -40_00, 1, 12),
    ...monthly("Two Plans", -55_00, 15, 12),
  ]
    .filter((r) => r.date >= "2026-01-01" && r.date <= "2026-12-22")
    .sort((a, b) => a.date.localeCompare(b.date));
  const stepped = store();
  const once = store();
  for (let i = 0; i < 12; i++) {
    const month = addMonths("2026-01", i);
    const batch = rows.filter((r) => r.date.startsWith(month));
    batch.forEach(stepped.add);
    write(stepped.db, () => {
      detectAfterSync(
        stepped.db,
        [...new Set(batch.map((r) => r.merchant))],
        i === 11 ? "2026-12-22" : dueOn(month, 31),
      );
      retype(stepped.db);
    });
  }
  rows.forEach(once.add);
  detectAll(once.db, "2026-12-22");
  const want = shape(once.db, "2026-12-22");
  assert.deepEqual(shape(stepped.db, "2026-12-22"), want);
  for (const merchant of ["Seasonal Power", "Pay 1+15"])
    assert.equal(
      want.bills.filter((b) => b.startsWith(merchant)).length,
      1,
      merchant,
    );
  assert.deepEqual(
    want.bills
      .filter((b) => b.startsWith("Two Plans"))
      .map((b) => b.split(" ")[2]),
    ["monthly", "monthly"],
  );
  detectAll(stepped.db, "2026-12-22");
  assert.deepEqual(shape(stepped.db, "2026-12-22"), want);
});

test("a small uncategorised weekly habit only waits for a click", () => {
  const { db, add } = store();
  for (const date of ["2026-03-02", "2026-03-09", "2026-03-16", "2026-03-23"])
    add({ date, amount: -525, merchant: "Corner Coffee" });
  detectAll(db, "2026-03-24");
  assert.deepEqual(
    bills(db, "2026-03-24").map((b) => b.decision),
    ["suggested"],
  );
});

test("an expected credit set by an edit gets occurrences and keeps them", () => {
  const { db, add } = store();
  monthly("Apartment Rent", -150_000, 1, 3).forEach(add);
  detectAll(db, "2026-03-10");
  const id = bills(db, "2026-03-10")[0]!.id;
  const credits = () =>
    getRecurring(db, id, "2026-03-10")!.occurrences.filter((o) => o.credit)
      .length;
  updateRecurring(db, id, { expectedCreditCents: 75_000 }, "2026-03-10");
  const count = credits();
  assert.ok(count >= 3);
  updateRecurring(db, id, { amountCents: -160_000 }, "2026-03-10");
  assert.equal(credits(), count);
  detectAll(db, "2026-03-10");
  assert.equal(credits(), count);
});

test("an ended bill has no next date", () => {
  const { db, add } = store();
  monthly("City Magazine", -12_00, 10, 4).forEach(add);
  detectAll(db, "2026-04-20");
  detectAll(db, "2026-10-10");
  const [bill] = bills(db, "2026-10-10");
  assert.equal(bill?.ended, true);
  assert.equal(bill?.nextDate, null);
});

test("a monthly series with an eightfold spread is not suggested", () => {
  const { db, add } = store();
  [20, 160, 45].forEach((dollars, i) =>
    add({
      date: dueOn(addMonths("2026-01", i), 5),
      amount: -dollars * 100,
      merchant: "Odd Shop",
    }),
  );
  detectAll(db, "2026-03-10");
  assert.deepEqual(bills(db, "2026-03-10"), []);
});

test("a sync touching 20 merchants is quick at 20,000 transactions", () => {
  const { db, add } = store();
  db.transaction(() => {
    for (let i = 0; i < 20_000; i++)
      add({
        date: dueOn(addMonths("2025-01", i % 12), (i % 28) + 1),
        amount: -100 - (i % 50),
        merchant: `Merchant ${i % 400}`,
      });
    for (let m = 0; m < 20; m++)
      monthly(`Bill ${m}`, -10_00 - m * 100, m + 1, 6).forEach(add);
  })();
  const merchants = Array.from({ length: 20 }, (_, m) => `Bill ${m}`);
  detectAll(db, "2026-06-25");
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const start = performance.now();
    write(db, () => detectAfterSync(db, merchants, "2026-06-25"));
    best = Math.min(best, performance.now() - start);
  }
  console.log(`sync of 20 merchants at 20k: ${best.toFixed(1)} ms`);
  assert.ok(best < 300, `${best} ms`);
}, 60_000);

const sync = (db: Db, merchant: string, today: string) =>
  write(db, () => detectAfterSync(db, [merchant], today));

test("dates dropped by an edit don't come back as overdue", () => {
  const { db, add } = store();
  monthly("Water Works", -300_00, 15, 4).forEach(add);
  detectAll(db, "2026-04-20");
  const [bill] = bills(db, "2026-04-20");
  updateRecurring(db, bill!.id, { interval: "quarterly" }, "2026-04-20");
  const next = getRecurring(db, bill!.id, "2026-04-20")!.nextDate;
  assert.equal(next, "2026-07-15");
  monthly("Water Works", -300_00, 15, 7).slice(6).forEach(add);
  sync(db, "Water Works", "2026-07-20");
  assert.equal(matched(db).length, 5);
  assert.equal(
    getRecurring(db, bill!.id, "2026-07-20")!.nextDate,
    "2026-10-15",
  );
});

test("a dismissed bill stays away after a price rise, a stopped one too", () => {
  for (const refuse of [dismissRecurring, stopRecurring]) {
    const { db, add } = store();
    monthly("Fit Club", -100_00, 5, 3).forEach(add);
    detectAll(db, "2026-03-20");
    refuse(db, bills(db, "2026-03-20")[0]!.id, "2026-03-20");
    monthly("Fit Club", -110_00, 5, 5).slice(3).forEach(add);
    sync(db, "Fit Club", "2026-05-20");
    assert.deepEqual(
      bills(db, "2026-05-20").filter((b) => b.decision === "confirmed"),
      [],
    );
  }
});

test("a stopped suggestion isn't confirmed by a third charge", () => {
  const { db, add } = store();
  monthly("City Magazine", -12_00, 10, 2).forEach(add);
  detectAll(db, "2026-02-20");
  stopRecurring(db, bills(db, "2026-02-20")[0]!.id, "2026-02-20");
  monthly("City Magazine", -12_00, 10, 3).slice(2).forEach(add);
  sync(db, "City Magazine", "2026-03-20");
  assert.deepEqual(matched(db), []);
});

test("an added bill can be undone after detection saw a new price", () => {
  const { db, add } = store();
  const ids = [
    ...monthly("Reel Box", -15_99, 12, 2),
    ...monthly("Reel Box", -18_99, 12, 3).slice(2),
  ].map(add);
  const added = addFromTransaction(db, ids[0]!, "2026-03-20")!;
  const batch = db
    .prepare(
      "SELECT batch_id FROM audit_log WHERE row_id=? AND field='$created'",
    )
    .pluck()
    .get(added.id) as string;
  assert.deepEqual(
    undo(db, { actor: "user" }, batch, "2026-03-20").skipped,
    [],
  );
  assert.equal(
    bills(db, "2026-03-20").some((b) => b.id === added.id),
    false,
  );
});

test("a refused subscription's new price is still the refused one", () => {
  const { db, add } = store();
  const video = (amount: number, from: number, to: number) =>
    monthly("Pixel Store", amount, 4, to).slice(from).forEach(add);
  video(-9_99, 0, 3);
  monthly("Pixel Store", -14_99, 18, 5).forEach(add);
  detectAll(db, "2026-03-25");
  const small = bills(db, "2026-03-25").find((b) => b.amountCents === -9_99)!;
  dismissRecurring(db, small.id, "2026-03-25");
  video(-12_99, 3, 5);
  sync(db, "Pixel Store", "2026-05-25");
  assert.deepEqual(
    bills(db, "2026-05-25")
      .filter((b) => b.decision !== "dismissed")
      .map((b) => b.amountCents),
    [-14_99],
  );
});

test("a stopped bill with an edited amount stays stopped", () => {
  const { db, add } = store();
  monthly("Fit Club", -100_00, 5, 3).forEach(add);
  detectAll(db, "2026-03-20");
  const { id } = bills(db, "2026-03-20")[0]!;
  updateRecurring(db, id, { amountCents: -90_00 }, "2026-03-20");
  stopRecurring(db, id, "2026-03-20");
  monthly("Fit Club", -110_00, 5, 5).slice(3).forEach(add);
  sync(db, "Fit Club", "2026-05-20");
  assert.deepEqual(
    bills(db, "2026-05-20").filter((b) => b.decision === "confirmed"),
    [],
  );
});

test("a bill with an edited amount stays refused at any later price", () => {
  for (const refuse of [dismissRecurring, stopRecurring])
    for (const second of [false, true]) {
      const { db, add } = store();
      const video = (amount: number, from: number, to: number) =>
        monthly("Pixel Store", amount, 4, to).slice(from).forEach(add);
      video(-9_99, 0, 3);
      if (second) monthly("Pixel Store", -14_99, 18, 6).forEach(add);
      detectAll(db, "2026-03-25");
      const { id } = bills(db, "2026-03-25").find(
        (b) => b.amountCents === -9_99,
      )!;
      updateRecurring(db, id, { amountCents: -9_50 }, "2026-03-25");
      refuse(db, id, "2026-03-25");
      video(-12_99, 3, 6);
      sync(db, "Pixel Store", "2026-06-25");
      assert.deepEqual(
        bills(db, "2026-06-25")
          .filter((b) => b.decision !== "dismissed")
          .map((b) => b.amountCents),
        second ? [-14_99] : [],
      );
    }
});

test("a new subscription just after a refused charge is its own bill", () => {
  const { db, add } = store();
  monthly("Pixel Store", -10_00, 4, 3).forEach(add);
  detectAll(db, "2026-03-05");
  dismissRecurring(db, bills(db, "2026-03-05")[0]!.id, "2026-03-05");
  monthly("Pixel Store", -14_00, 6, 5).slice(2).forEach(add);
  sync(db, "Pixel Store", "2026-05-25");
  assert.deepEqual(
    bills(db, "2026-05-25")
      .filter((b) => b.decision !== "dismissed")
      .map((b) => b.amountCents),
    [-14_00],
  );
});

test("expected pay never lowers what bills still cost", () => {
  const { db, add } = store();
  monthly("Work Payroll", 2_900_00, 15, 3).forEach(add);
  monthly("Home Rent", -1_500_00, 28, 3).forEach(add);
  const today = "2026-04-10";
  detectAll(db, today);
  assert.equal(bills(db, today).length, 2);
  assert.equal(
    summarizeMonth(db, { asOf: today }).recurringExpectedCents,
    1_500_00,
  );
});

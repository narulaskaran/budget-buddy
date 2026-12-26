// Recurring bills as derived data: the failures that two reviews confirmed.
import { summarizeMonth } from "../src/summary.ts";
import { loadFacts } from "../src/facts.ts";
import assert from "node:assert/strict";
import { test } from "vitest";
import {
  addMonths,
  dueOn,
  monthSummary,
  weekday,
  addDays,
} from "@budget-buddy/domain";
import { asToday, paths, setup } from "./helpers.ts";
import { matchesDomain } from "./ledger-helpers.ts";
import { migrations, start } from "../src/storage.ts";
import {
  addFromTransaction,
  billHistory,
  confirmRecurring,
  detectAfterSync,
  detectAll,
  dismissRecurring,
  getRecurring,
  listRecurrings,
  monthRecurring,
  stopRecurring,
  updateRecurring,
  yearlyTotals,
} from "../src/recurring.ts";
import { write, type Db } from "../src/database.ts";
import { retype } from "../src/typing.ts";
import { edit, undo } from "../src/audit.ts";
import { afterSync } from "../src/after-sync.ts";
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

test("a small uncategorized weekly habit only waits for a click", () => {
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

test("the month and the Recurring screen expect the same bills", () => {
  const { db, add } = store();
  monthly("City Magazine", -12_00, 10, 4).forEach(add);
  monthly("Home Rent", -2_000_00, 1, 6).forEach(add);
  monthly("Work Phone", -40_00, 25, 6).forEach(add);
  detectAll(db, "2026-04-20");
  for (const b of bills(db, "2026-04-20"))
    confirmRecurring(db, b.id, "2026-04-20");
  const phone = bills(db, "2026-04-20").find((b) => b.name === "Work Phone")!;
  const group = db
    .prepare(
      "INSERT INTO category_groups(name,excluded) VALUES('Work',1) RETURNING id",
    )
    .pluck()
    .get();
  const category = db
    .prepare(
      "INSERT INTO categories(name,group_id) VALUES('Expensed',?) RETURNING id",
    )
    .pluck()
    .get(group) as string;
  updateRecurring(db, phone.id, { categoryId: category }, "2026-04-20");
  const seen = new Set<number>();
  for (const today of [
    "2026-04-20",
    "2026-05-20",
    "2026-06-05",
    "2026-07-02",
  ]) {
    detectAll(db, today);
    retype(db);
    for (const ahead of [-1, 0, 1]) {
      const month = addMonths(today.slice(0, 7), ahead);
      const { stillToComeCents } = monthRecurring(db, month, today);
      const { recurringExpectedCents } = summarizeMonth(db, {
        asOf: today,
        month,
      });
      assert.equal(recurringExpectedCents, 0 - stillToComeCents, today + month);
      seen.add(recurringExpectedCents);
    }
  }
  // The magazine is expected in May, and by June it has probably ended.
  assert.ok(seen.has(12_00) || seen.has(2_012_00));
  assert.ok(seen.has(2_000_00));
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

test("pay (received and expected), bills, roommate credit and refunds agree in domain and SQL", () => {
  const { db, add } = store();
  const group = db
    .prepare("INSERT INTO category_groups(name) VALUES('Home') RETURNING id")
    .pluck()
    .get() as string;
  const cat = db
    .prepare(
      "INSERT INTO categories(group_id,name) VALUES(?,'Housing') RETURNING id",
    )
    .pluck()
    .get(group) as string;
  db.prepare(
    "INSERT INTO budget_baselines(category_id,from_month,amount_cents) VALUES(?,'2026-01',300000)",
  ).run(cat);

  // Paycheck (+$2,900 on 15th), rent (-$2,000 on 1st), electric (-$100 on 25th).
  const payIds = monthly("Work Payroll", 2_900_00, 15, 3, {
    primary: "INCOME",
    detailed: "INCOME_WAGES",
  }).map(add);
  monthly("Home Rent", -2_000_00, 1, 3).forEach(add);
  for (const date of ["2025-12-25", "2026-01-25", "2026-02-25"])
    add({
      date,
      amount: -100_00,
      merchant: "City Electric",
      primary: "RENT_AND_UTILITIES",
      detailed: "RENT_AND_UTILITIES_GAS_AND_ELECTRICITY",
    });
  // Non-recurring purchase (-$80) and refund (+$25).
  add({ date: "2026-03-05", amount: -80_00, merchant: "Corner Store" });
  add({ date: "2026-03-08", amount: 25_00, merchant: "Corner Store" });

  const marchToday = "2026-03-20";
  detectAll(db, marchToday);
  retype(db);
  const rent = bills(db, marchToday).find((b) => b.name === "Home Rent")!;
  updateRecurring(db, rent.id, { expectedCreditCents: 1_000_00 }, marchToday);
  // Adding a roommate's share keeps nextDate on the bill's next due date, not an old credit.
  assert.equal(getRecurring(db, rent.id, marchToday)?.nextDate, "2026-04-01");

  // March: paycheck arrived Mar 15 (stays income), rent paid (-$2,000), roommate credit
  // expected (+$1,000), electric expected (-$100), store -$80 + $25 refund = $55 spend.
  assert.equal(
    db
      .prepare("SELECT type FROM transactions WHERE id=?")
      .pluck()
      .get(payIds[2]),
    "income",
  );
  matchesDomain(db);
  const sqlMar = summarizeMonth(db, { asOf: marchToday, month: "2026-03" });
  const domMar = monthSummary(loadFacts(db), {
    asOf: marchToday,
    month: "2026-03",
  });
  assert.deepEqual(sqlMar, domMar);
  assert.equal(sqlMar.nonRecurringSpendCents, 55_00);
  assert.equal(sqlMar.recurringPaidCents, 2_000_00);
  assert.equal(sqlMar.recurringExpectedCents, -900_00);
  assert.equal(sqlMar.expectedBackCents, 1_000_00);
  assert.equal(sqlMar.freeToSpendCents, 1_845_00);

  // Roommate's share arrives: Rp drops to $1,000, Rr rises to $100 (electric).
  add({
    date: "2026-03-03",
    amount: 1_000_00,
    merchant: "Roommate",
    primary: "TRANSFER_IN",
    detailed: "TRANSFER_IN_ACCOUNT_TRANSFER",
  });
  detectAll(db, marchToday);
  retype(db);
  matchesDomain(db);
  const sqlPaidShare = summarizeMonth(db, {
    asOf: marchToday,
    month: "2026-03",
  });
  const domPaidShare = monthSummary(loadFacts(db), {
    asOf: marchToday,
    month: "2026-03",
  });
  assert.deepEqual(sqlPaidShare, domPaidShare);
  assert.equal(sqlPaidShare.recurringPaidCents, 1_000_00);
  assert.equal(sqlPaidShare.recurringExpectedCents, 100_00);
  assert.equal(sqlPaidShare.freeToSpendCents, 1_845_00);

  // April 10: paycheck expected Apr 15 never lowers Rr; overdue Mar electric + Apr rent
  // minus Apr roommate credit + Apr electric = $1,200.
  const aprilToday = "2026-04-10";
  detectAll(db, aprilToday);
  retype(db);
  matchesDomain(db);
  const sqlApr = summarizeMonth(db, { asOf: aprilToday, month: "2026-04" });
  const domApr = monthSummary(loadFacts(db), {
    asOf: aprilToday,
    month: "2026-04",
  });
  assert.deepEqual(sqlApr, domApr);
  assert.equal(sqlApr.recurringExpectedCents, 1_200_00);
  assert.equal(sqlApr.freeToSpendCents, 1_800_00);
});

test("refunds are never suggested as recurring income", () => {
  const { db, add } = store();
  add({ date: "2025-12-01", amount: -200_00, merchant: "Home Supplies" });
  add({ date: "2025-12-09", amount: 31_50, merchant: "Home Supplies" });
  add({ date: "2025-12-22", amount: 64_00, merchant: "Home Supplies" });
  add({ date: "2026-01-01", amount: -100_00, merchant: "Corner Shop" });
  add({ date: "2026-01-10", amount: 25_00, merchant: "Corner Shop" });
  add({ date: "2026-02-10", amount: 25_00, merchant: "Corner Shop" });
  retype(db);
  detectAll(db, "2026-03-10");
  assert.deepEqual(bills(db, "2026-03-10"), []);
});

test("upgrading past migration 0007 retypes already-matched pay back to income", () => {
  const p = paths();
  const old = start(p, migrations().slice(0, 7));
  const account = old.db
    .prepare(
      "INSERT INTO accounts(kind,name) VALUES('checking','Household') RETURNING id",
    )
    .pluck()
    .get() as string;
  const ids = ["2026-01-15", "2026-02-15", "2026-03-15"].map(
    (date) =>
      old.db
        .prepare(
          `INSERT INTO transactions(account_id,date,amount_cents,merchant,description,plaid_primary,plaid_detailed)
           VALUES(?,?,290000,'Work Payroll','Work Payroll','INCOME','INCOME_WAGES') RETURNING id`,
        )
        .pluck()
        .get(account, date) as string,
  );
  asToday(old.db, () => detectAll(old.db, "2026-03-20"));
  // Simulate pre-0007 typing having stored matched pay as regular/recurring.
  old.db
    .prepare(
      "UPDATE transactions SET type='regular', type_reason='recurring' WHERE merchant='Work Payroll'",
    )
    .run();
  old.db.prepare("DELETE FROM typing_queue").run();
  old.close();

  const upgraded = start(p);
  try {
    for (const id of ids) {
      assert.equal(
        upgraded.db
          .prepare("SELECT type FROM transactions WHERE id=?")
          .pluck()
          .get(id),
        "income",
      );
      assert.equal(
        upgraded.db
          .prepare(
            "SELECT recurring FROM v_ledger_lines WHERE transaction_id=?",
          )
          .pluck()
          .get(id),
        0,
      );
    }
    assert.equal(
      upgraded.db.prepare("SELECT count(*) FROM typing_queue").pluck().get(),
      0,
    );
    matchesDomain(upgraded.db);
  } finally {
    upgraded.close();
  }
});

test("a charge the bank took back is not a bill's first or a price change", () => {
  const { db, add } = store();
  const ids = monthly("Film Streaming", -15_99, 4, 5).map(add);
  detectAll(db, "2026-05-10");
  const first = () => billHistory(db, "2026-05-10")[0]!.first!.date;
  assert.equal(first(), "2026-01-04");
  db.prepare("UPDATE transactions SET deleted_at='x' WHERE id=?").run(ids[0]);
  db.prepare("UPDATE transactions SET voided=1 WHERE id=?").run(ids[1]);
  assert.equal(first(), "2026-03-04");
});

test("a share left out counts your part alone, from the bill to its payment", () => {
  const { db, add } = store();
  const group = db
    .prepare("INSERT INTO category_groups(name) VALUES('Home') RETURNING id")
    .pluck()
    .get() as string;
  const cat = db
    .prepare(
      "INSERT INTO categories(group_id,name) VALUES(?,'Housing') RETURNING id",
    )
    .pluck()
    .get(group) as string;
  db.prepare(
    "INSERT INTO budget_baselines(category_id,from_month,amount_cents) VALUES(?,'2026-01',100000)",
  ).run(cat);
  const rents = monthly("Home Rent", -2_000_00, 1, 3).map(add);
  const march = "2026-03-20";
  detectAll(db, march);
  retype(db);
  const rent = bills(db, march).find((b) => b.name === "Home Rent")!;
  const partsOf = (id: string) =>
    db
      .prepare(
        "SELECT amount_cents, excluded FROM transaction_splits WHERE transaction_id=? AND deleted_at IS NULL ORDER BY amount_cents, excluded",
      )
      .raw()
      .all(id);
  const summary = (asOf: string) => {
    matchesDomain(db);
    const month = asOf.slice(0, 7);
    const sql = summarizeMonth(db, { asOf, month });
    assert.deepEqual(sql, monthSummary(loadFacts(db), { asOf, month }));
    return [sql.recurringPaidCents, sql.recurringExpectedCents];
  };

  assert.throws(
    () => updateRecurring(db, rent.id, { shareLeftOut: true }, march),
    /Bad share/,
  );
  const { batch, shareLeftOut } = updateRecurring(
    db,
    rent.id,
    { expectedCreditCents: 800_00, shareLeftOut: true },
    march,
  );
  assert.equal(shareLeftOut, true);
  for (const id of rents)
    assert.deepEqual(partsOf(id), [
      [-1_200_00, 0],
      [-800_00, 1],
    ]);
  assert.deepEqual(summary(march), [1_200_00, 0]);

  // The money coming back is not counted against the rent as well.
  add({
    date: "2026-03-02",
    amount: 800_00,
    merchant: "Roommate",
    primary: "TRANSFER_IN",
    detailed: "TRANSFER_IN_ACCOUNT_TRANSFER",
  });
  const sync = (id: string, today: string) =>
    afterSync(db, { transactionIds: [id], merchants: ["Home Rent"] }, today);
  detectAll(db, march);
  retype(db);
  assert.deepEqual(summary(march), [1_200_00, 0]);

  // Next month: your part is still to come, then paid.
  detectAll(db, "2026-04-01");
  retype(db);
  assert.equal(
    summarizeMonth(db, { asOf: "2026-04-01" }).expectedBackCents,
    0,
    "a share left out is not a payback",
  );
  assert.deepEqual(summary("2026-04-01"), [0, 1_200_00]);
  const april = add({
    date: "2026-04-01",
    amount: -2_000_00,
    merchant: "Home Rent",
  });
  sync(april, "2026-04-02");
  assert.deepEqual(summary("2026-04-02"), [1_200_00, 0]);

  // A split the user takes off stays off.
  edit(db, { actor: "user" }, [
    { entity: "transactions", rowId: april, parts: [] },
  ]);
  sync(april, "2026-04-02");
  assert.deepEqual(partsOf(april), []);

  undo(db, { actor: "user" }, batch!);
  assert.deepEqual(partsOf(rents[0]!), []);
  assert.equal(getRecurring(db, rent.id, "2026-04-02")?.shareLeftOut, false);
  matchesDomain(db);
});

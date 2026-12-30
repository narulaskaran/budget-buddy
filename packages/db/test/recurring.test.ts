import { undo } from "../src/audit.ts";
import assert from "node:assert/strict";
import { test } from "vitest";
import { setup } from "./helpers.ts";
import { insert } from "./ledger-helpers.ts";
import {
  addFromTransaction,
  detectAfterSync,
  detectAll,
  dismissRecurring,
  getRecurring,
  listRecurrings,
  monthRecurring,
  matchOccurrence,
  skipOccurrence,
  stopRecurring,
  updateRecurring,
  yearlyTotals,
} from "../src/recurring.ts";
import { write } from "../src/database.ts";
import { retype } from "../src/typing.ts";

function seedAccount(db: ReturnType<typeof setup>["db"]) {
  return db
    .prepare(
      "INSERT INTO accounts(kind,name) VALUES('checking','Household') RETURNING id",
    )
    .pluck()
    .get() as string;
}

function addTx(
  db: ReturnType<typeof setup>["db"],
  account: string,
  date: string,
  amount: number,
  merchant: string,
  extra: Record<string, string | number | null> = {},
) {
  const id = db.prepare("SELECT uuid7()").pluck().get() as string;
  insert(db, "transactions", {
    id,
    account_id: account,
    date,
    amount_cents: amount,
    merchant,
    description: merchant,
    plaid_primary: extra.plaid_primary ?? "RENT_AND_UTILITIES",
    plaid_detailed: extra.plaid_detailed ?? "RENT_AND_UTILITIES_RENT",
    ...extra,
  });
  return id;
}

function snapshot(db: ReturnType<typeof setup>["db"]) {
  return {
    bills: db
      .prepare(
        "SELECT id, decision, amount_cents, interval, anchor_day FROM recurrings ORDER BY id",
      )
      .all(),
    occ: db
      .prepare(
        "SELECT id, due_date, status, matched_transaction_id, deleted_at FROM recurring_occurrences ORDER BY id",
      )
      .all(),
  };
}

test("clear monthly bills are confirmed, matched, and counted", () => {
  const { db } = setup();
  const account = seedAccount(db);
  const ids = ["2026-01-01", "2026-02-01", "2026-03-01"].map((date) =>
    addTx(db, account, date, -150_000, "Apartment Rent"),
  );
  detectAll(db, "2026-03-10");
  retype(db);
  const list = listRecurrings(db, { limit: 20 }, "2026-03-10");
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0]?.decision, "confirmed");
  const bill = getRecurring(db, list.items[0]!.id, "2026-03-10")!;
  const matched = bill.occurrences.filter((o) => o.status === "matched");
  assert.equal(matched.length, 3);
  assert.deepEqual(
    matched.map((o) => o.matchedTransactionId).sort(),
    [...ids].sort(),
  );
});

test("a second detection run changes nothing", () => {
  const { db } = setup();
  const account = seedAccount(db);
  for (const date of ["2026-01-05", "2026-02-05", "2026-03-05"])
    addTx(db, account, date, -6800, "Power Company", {
      plaid_detailed: "RENT_AND_UTILITIES_GAS_AND_ELECTRICITY",
    });
  detectAll(db, "2026-03-10");
  const before = snapshot(db);
  detectAll(db, "2026-03-10");
  assert.deepEqual(snapshot(db), before);
});

test("dismissing one of two subscriptions leaves the other", () => {
  const { db } = setup();
  const account = seedAccount(db);
  for (const date of ["2026-01-04", "2026-02-04", "2026-03-04"])
    addTx(db, account, date, -999, "App Store", {
      plaid_primary: "ENTERTAINMENT",
      plaid_detailed: "ENTERTAINMENT_TV_AND_MOVIES",
    });
  for (const date of ["2026-01-18", "2026-02-18", "2026-03-18"])
    addTx(db, account, date, -1499, "App Store", {
      plaid_primary: "ENTERTAINMENT",
      plaid_detailed: "ENTERTAINMENT_MUSIC_AND_AUDIO",
    });
  detectAll(db, "2026-03-20");
  const items = listRecurrings(db, { limit: 10 }, "2026-03-20").items;
  assert.equal(items.length, 2);
  dismissRecurring(db, items[0]!.id, "2026-03-20");
  detectAll(db, "2026-03-20");
  const left = listRecurrings(db, { limit: 10 }, "2026-03-20").items;
  assert.equal(left.length, 1);
  assert.equal(left[0]!.id, items[1]!.id);
});

test("an edited next date and amount survive a later detection run", () => {
  const { db } = setup();
  const account = seedAccount(db);
  for (const date of ["2026-01-01", "2026-02-01", "2026-03-01"])
    addTx(db, account, date, -150_000, "Apartment Rent");
  detectAll(db, "2026-03-10");
  const id = listRecurrings(db, { limit: 5 }, "2026-03-10").items[0]!.id;
  updateRecurring(
    db,
    id,
    { amountCents: -160_000, nextDate: "2026-04-15" },
    "2026-03-10",
  );
  detectAll(db, "2026-03-10");
  const bill = getRecurring(db, id, "2026-03-10")!;
  assert.equal(bill.amountCents, -160_000);
  assert.equal(bill.nextDate, "2026-04-15");
  assert.equal(
    bill.occurrences.some(
      (o) => o.dueDate === "2026-04-01" && o.status !== "matched",
    ),
    false,
  );
});

test("monthly edited to quarterly is not turned back by detection", () => {
  const { db } = setup();
  const account = seedAccount(db);
  for (const date of ["2026-01-15", "2026-02-15", "2026-03-15"])
    addTx(db, account, date, -300_00, "Quarterly Tax", {
      plaid_primary: "GENERAL_SERVICES",
    });
  detectAll(db, "2026-03-20");
  const id = listRecurrings(db, { limit: 5 }, "2026-03-20").items[0]!.id;
  updateRecurring(db, id, { interval: "quarterly" }, "2026-03-20");
  detectAll(db, "2026-03-20");
  assert.equal(getRecurring(db, id, "2026-03-20")?.interval, "quarterly");
});

test("two shared bills and one credit match the credit once", () => {
  const { db } = setup();
  const account = seedAccount(db);
  const a = addFromTransaction(
    db,
    addTx(db, account, "2026-03-01", -200_000, "Shared Rent"),
    "2026-03-10",
  )!;
  const b = addFromTransaction(
    db,
    addTx(db, account, "2026-03-01", -120_000, "Shared Power"),
    "2026-03-10",
  )!;
  updateRecurring(db, a.id, { expectedCreditCents: 100_000 }, "2026-03-10");
  updateRecurring(db, b.id, { expectedCreditCents: 100_000 }, "2026-03-10");
  addTx(db, account, "2026-03-02", 100_000, "Roommate", {
    plaid_primary: "TRANSFER_IN",
    plaid_detailed: "TRANSFER_IN_ACCOUNT_TRANSFER",
  });
  detectAll(db, "2026-03-10");
  const credits = [a.id, b.id].flatMap((id) =>
    getRecurring(db, id, "2026-03-10")!.occurrences.filter(
      (o) => o.credit && o.status === "matched",
    ),
  );
  assert.equal(credits.length, 1);
});

test("a share answered as spending closes its credit, and own transfers never do", () => {
  const { db } = setup();
  const account = seedAccount(db);
  const savings = seedAccount(db);
  const rent = addFromTransaction(
    db,
    addTx(db, account, "2026-03-01", -200_000, "Shared Rent"),
    "2026-03-10",
  )!;
  const transfer = (into: string, cents: number, primary: string) =>
    addTx(db, into, "2026-03-02", cents, "Transfer", {
      plaid_primary: primary,
      plaid_detailed: `${primary}_ACCOUNT_TRANSFER`,
    });
  // As near the share as the share itself, but it came from the other account.
  transfer(account, -100_000, "TRANSFER_OUT");
  const own = transfer(savings, 100_000, "TRANSFER_IN");
  updateRecurring(db, rent.id, { expectedCreditCents: 100_000 }, "2026-03-10");
  const credit = () =>
    getRecurring(db, rent.id, "2026-03-10")!.occurrences.find((o) => o.credit)!;
  assert.equal(credit().matchedTransactionId, null);
  const share = addTx(db, account, "2026-03-04", 100_000, "Roommate", {
    plaid_primary: "TRANSFER_IN",
    plaid_detailed: "TRANSFER_IN_ACCOUNT_TRANSFER",
    user_type: "regular",
  });
  detectAll(db, "2026-03-10");
  assert.notEqual(credit().matchedTransactionId, own);
  assert.equal(credit().matchedTransactionId, share);
});

test("a magazine cancelled in April is ended by October", () => {
  const { db } = setup();
  const account = seedAccount(db);
  for (const date of ["2026-01-10", "2026-02-10", "2026-03-10", "2026-04-10"])
    addTx(db, account, date, -12_00, "City Magazine", {
      plaid_primary: "GENERAL_SERVICES",
    });
  detectAll(db, "2026-04-20");
  detectAll(db, "2026-10-10");
  const bill = listRecurrings(db, { limit: 5 }, "2026-10-10").items[0]!;
  assert.equal(bill.ended, true);
  const month = monthRecurring(db, "2026-10", "2026-10-10");
  assert.equal(month.overdue.length, 0);
  assert.equal(yearlyTotals(db, "2026-10-10").totalCents, 0);
});

test("rent, internet and payroll appear in one month", () => {
  const { db } = setup();
  const account = seedAccount(db);
  for (const date of ["2026-01-01", "2026-02-01", "2026-03-01"])
    addTx(db, account, date, -150_000, "Apartment Rent");
  for (const date of ["2026-01-07", "2026-02-07", "2026-03-07"])
    addTx(db, account, date, -72_00, "Internet Provider", {
      plaid_detailed: "RENT_AND_UTILITIES_INTERNET_AND_CABLE",
    });
  for (const date of [
    "2026-01-15",
    "2026-01-30",
    "2026-02-13",
    "2026-02-27",
    "2026-03-13",
    "2026-03-31",
  ])
    addTx(db, account, date, 200_000, "Employer Payroll", {
      plaid_primary: "INCOME",
      plaid_detailed: "INCOME_WAGES",
    });
  detectAll(db, "2026-03-20");
  const month = monthRecurring(db, "2026-03", "2026-03-20");
  assert.ok(month.paid.length >= 3);
  assert.ok(month.yearly.totalCents < 0);
  assert.ok(month.yearly.incomeCents > 0);
  assert.ok(month.paid.every((row) => "credit" in row));
});

test("pending matches survive posting, skip and stop work", () => {
  const { db } = setup();
  const account = seedAccount(db);
  addTx(db, account, "2026-01-01", -150_000, "Apartment Rent");
  addTx(db, account, "2026-02-01", -150_000, "Apartment Rent");
  const pending = addTx(db, account, "2026-03-01", -150_000, "Apartment Rent", {
    pending: 1,
  });
  detectAll(db, "2026-03-10");
  const id = listRecurrings(db, { limit: 5 }, "2026-03-10").items[0]!.id;
  const held = monthRecurring(db, "2026-03", "2026-03-10");
  assert.equal(held.paid.length, 0);
  assert.equal(held.stillToComeCents, -150_000);
  const posted = addTx(db, account, "2026-03-02", -150_000, "Apartment Rent", {
    pending_transaction_id: pending,
  });
  db.prepare("UPDATE transactions SET deleted_at='2026-03-02' WHERE id=?").run(
    pending,
  );
  detectAll(db, "2026-03-10");
  const bill = getRecurring(db, id, "2026-03-10")!;
  assert.ok(bill.occurrences.some((o) => o.matchedTransactionId === posted));
  const future = bill.occurrences.find(
    (o) => o.status === "expected" || o.status === "overdue",
  );
  if (future) skipOccurrence(db, future.id, "2026-03-10");
  stopRecurring(db, id, "2026-03-10");
  assert.equal(getRecurring(db, id, "2026-03-10")?.stopped, true);
});

test("detectAfterSync only needs the merchants that changed", () => {
  const { db } = setup();
  const account = seedAccount(db);
  for (const date of ["2026-01-18", "2026-02-18", "2026-03-18"])
    addTx(db, account, date, -4500, "Phone Carrier", {
      plaid_detailed: "RENT_AND_UTILITIES_TELEPHONE",
    });
  detectAll(db, "2026-03-20");
  addTx(db, account, "2026-04-18", -4500, "Phone Carrier", {
    plaid_detailed: "RENT_AND_UTILITIES_TELEPHONE",
  });
  write(db, () => {
    detectAfterSync(db, ["Phone Carrier"], "2026-04-20");
    retype(db);
  });
  const bill = listRecurrings(db, { limit: 5 }, "2026-04-20").items[0]!;
  const full = getRecurring(db, bill.id, "2026-04-20")!;
  assert.ok(
    full.occurrences.some(
      (o) => o.dueDate.startsWith("2026-04") && o.status === "matched",
    ),
  );
});

test("month by month sync matches detecting once at the end", () => {
  const { db } = setup();
  const account = seedAccount(db);
  const addMonth = (month: string) => {
    addTx(db, account, `${month}-01`, -150_000, "Apartment Rent");
    addTx(db, account, `${month}-07`, -72_00, "Internet Provider", {
      plaid_detailed: "RENT_AND_UTILITIES_INTERNET_AND_CABLE",
    });
    addTx(db, account, `${month}-12`, -525, "Corner Coffee", {
      plaid_primary: "FOOD_AND_DRINK",
      plaid_detailed: "FOOD_AND_DRINK_COFFEE",
    });
  };
  for (const month of [
    "2025-01",
    "2025-02",
    "2025-03",
    "2025-04",
    "2025-05",
    "2025-06",
  ]) {
    addMonth(month);
    write(db, () => {
      detectAfterSync(
        db,
        ["Apartment Rent", "Internet Provider", "Corner Coffee"],
        `${month}-20`,
      );
    });
  }
  const stepped = listRecurrings(db, { limit: 20 }, "2025-06-20")
    .items.filter((b) => b.decision === "confirmed")
    .map((b) => b.merchant)
    .sort();
  const { db: once } = setup();
  const account2 = seedAccount(once);
  for (const month of [
    "2025-01",
    "2025-02",
    "2025-03",
    "2025-04",
    "2025-05",
    "2025-06",
  ]) {
    addTx(once, account2, `${month}-01`, -150_000, "Apartment Rent");
    addTx(once, account2, `${month}-07`, -72_00, "Internet Provider", {
      plaid_detailed: "RENT_AND_UTILITIES_INTERNET_AND_CABLE",
    });
    addTx(once, account2, `${month}-12`, -525, "Corner Coffee", {
      plaid_primary: "FOOD_AND_DRINK",
      plaid_detailed: "FOOD_AND_DRINK_COFFEE",
    });
  }
  detectAll(once, "2025-06-20");
  const ended = listRecurrings(once, { limit: 20 }, "2025-06-20")
    .items.filter((b) => b.decision === "confirmed")
    .map((b) => b.merchant)
    .sort();
  assert.deepEqual(stepped, ended);
  const before = snapshot(db);
  detectAll(db, "2025-06-20");
  assert.deepEqual(snapshot(db), before);
});

test("20,000 transactions stay inside the timing allowance", () => {
  const { db } = setup();
  const account = seedAccount(db);
  const insertTx = db.prepare(
    "INSERT INTO transactions(account_id,date,amount_cents,merchant,description) VALUES(?,?,?,?,?)",
  );
  db.transaction(() => {
    for (const date of ["2026-01-01", "2026-02-01", "2026-03-01"])
      insertTx.run(account, date, -150_000, "Apartment Rent", "Apartment Rent");
    for (let i = 0; i < 20_000; i++) {
      const day = String((i % 28) + 1).padStart(2, "0");
      const month = String((i % 12) + 1).padStart(2, "0");
      insertTx.run(
        account,
        `2025-${month}-${day}`,
        -100 - (i % 50),
        i % 17 === 0 ? "Corner Coffee" : `Merchant ${i % 200}`,
        "row",
      );
    }
  })();
  const start = performance.now();
  detectAll(db, "2026-03-10");
  const fullMs = performance.now() - start;
  addTx(db, account, "2026-04-01", -150_000, "Apartment Rent");
  const syncStart = performance.now();
  write(db, () => {
    detectAfterSync(db, ["Apartment Rent"], "2026-04-02");
  });
  const syncMs = performance.now() - syncStart;
  console.log(
    `detectAll 20k: ${fullMs.toFixed(1)} ms; after sync: ${syncMs.toFixed(1)} ms`,
  );
  assert.ok(fullMs < 1500, `from scratch ${fullMs} ms`);
  assert.ok(syncMs < 250, `after sync ${syncMs} ms`);
}, 30_000);

test("a late share closes only its chosen occurrence through detection and Undo", () => {
  const { db } = setup();
  const account = seedAccount(db);
  const today = "2026-03-15";
  const charge = addTx(db, account, "2026-03-01", -200000, "Housing");
  const bill = addFromTransaction(db, charge, today)!;
  updateRecurring(db, bill.id, { expectedCreditCents: 100000 }, today);
  const payment = addTx(db, account, "2026-03-09", 100000, "Roommate");
  detectAll(db, today);
  const month = () => monthRecurring(db, "2026-03", today);
  const slot = month().overdue.find((o) => o.credit)!;
  assert.equal(month().stillToComeCents, 100000);
  assert.throws(
    () => matchOccurrence(db, slot.id, charge, today),
    /Incompatible/,
  );
  assert.throws(
    () => matchOccurrence(db, "missing", payment, today),
    /Unknown occurrence/,
  );
  assert.throws(
    () => matchOccurrence(db, slot.id, "missing", today),
    /Unknown transaction/,
  );
  const invalidRows: Record<string, string | number>[] = [
    { pending: 1 },
    { user_type: "transfer" },
    { type: "transfer" },
  ];
  for (const extra of invalidRows) {
    const invalid = addTx(db, account, "2026-03-11", 100000, "Other", extra);
    assert.throws(
      () => matchOccurrence(db, slot.id, invalid, today),
      /Incompatible/,
    );
  }
  const batch = matchOccurrence(db, slot.id, payment, today)!;
  detectAll(db, today);
  assert.equal(
    month().paid.find((o) => o.id === slot.id)?.matchedTransactionId,
    payment,
  );
  assert.equal(month().stillToComeCents, 0);
  assert.throws(
    () => matchOccurrence(db, slot.id, payment, today),
    /unavailable/,
  );
  const next = monthRecurring(db, "2026-04", today).upcoming.find(
    (o) => o.credit,
  )!;
  assert.throws(
    () => matchOccurrence(db, next.id, payment, today),
    /Already linked/,
  );
  undo(db, { actor: "user" }, batch, today);
  assert.equal(
    month().overdue.find((o) => o.id === slot.id)?.matchedTransactionId,
    null,
  );
  assert.equal(month().stillToComeCents, 100000);
});

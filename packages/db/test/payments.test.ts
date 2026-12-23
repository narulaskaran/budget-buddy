// Money paid back over Venmo against what it pays back.
import { expect, test } from "vitest";
import { afterSync } from "../src/after-sync.ts";
import type { Db } from "../src/database.ts";
import { categoryTotals, monthTotals } from "../src/ledger.ts";
import {
  filePart,
  linePayment,
  savePayments,
  type NewPayment,
} from "../src/payments.ts";
import {
  addFromTransaction,
  getRecurring,
  updateRecurring,
} from "../src/recurring.ts";
import { listReview } from "../src/review.ts";
import { categoryForPlaid } from "../src/starter.ts";
import {
  clearSplits,
  getTransaction,
  patchTransaction,
  setSplits,
  undoBatch,
} from "../src/transactions.ts";
import { setup } from "./helpers.ts";
import { matchesDomain } from "./ledger-helpers.ts";

const TODAY = "2026-04-20";

function world() {
  const { db } = setup();
  const account = (kind: string) =>
    db
      .prepare("INSERT INTO accounts(kind,name) VALUES(?,?) RETURNING id")
      .pluck()
      .get(kind, kind) as string;
  const [checking, savings] = [account("checking"), account("savings")];
  const line = (
    date: string,
    cents: number,
    merchant = "Venmo",
    plaid = cents > 0 ? "TRANSFER_IN" : "TRANSFER_OUT",
    accountId = checking,
  ) =>
    db
      .prepare(
        `INSERT INTO transactions(account_id,date,amount_cents,merchant,description,plaid_primary,plaid_detailed)
 VALUES(?,?,?,?,?,?,?) RETURNING id`,
      )
      .pluck()
      .get(
        accountId,
        date,
        cents,
        merchant,
        merchant.toUpperCase(),
        plaid.startsWith("TRANSFER") ? plaid : plaid.split("_AND_")[0]!,
        plaid,
      ) as string;
  let n = 0;
  const pay = (
    kind: NewPayment["kind"],
    date: string,
    amountCents: number,
    note: string | null = null,
    from: NewPayment["from"] = kind === "paid" ? "bank" : "balance",
  ): NewPayment => ({
    messageId: `m${++n}`,
    paymentId: `400${n}`,
    kind,
    person: kind === "cash-out" ? null : "Alex Example",
    note,
    amountCents,
    from,
    at: `${date}T12:00:${String(n).padStart(2, "0")}.000Z`,
    date,
  });
  const sync = (...ids: string[]) =>
    afterSync(
      db,
      {
        transactionIds: ids,
        merchants: ids.map((id) => getTransaction(db, id).merchant),
      },
      TODAY,
    );
  const save = (...payments: NewPayment[]) =>
    savePayments(db, { payments, unsigned: 0, readTo: null }, TODAY);
  const of = (key: string) => categoryForPlaid(db, key)!;
  return { db, line, pay, sync, save, of, savings };
}

const parts = (db: Db, id: string) =>
  db
    .prepare(
      `SELECT amount_cents AS cents, category_id AS category, excluded, date
 FROM transaction_splits WHERE transaction_id=? AND deleted_at IS NULL
 ORDER BY date IS NULL, date, amount_cents DESC`,
    )
    .all(id);
const spent = (db: Db, month: string, category: string | null) =>
  categoryTotals(db, month).get(category) ?? 0;

const RENT = "RENT_AND_UTILITIES_RENT";
const FOOD = "FOOD_AND_DRINK_RESTAURANT";

test("a payment is spending in its note's category, and is asked about when it says nothing", () => {
  const w = world();
  const dinner = w.line("2026-03-05", -3000);
  const odd = w.line("2026-03-06", -700);
  const other = w.line("2026-03-07", -900);
  // The same size into savings the same week: not the other side of a payment.
  const own = w.line("2026-03-07", 3000, "Transfer", "TRANSFER_IN", w.savings);
  w.sync(dinner, odd, other, own);
  expect(getTransaction(w.db, dinner).type).toBe("transfer");
  w.save(
    w.pay("paid", "2026-03-04", 3000, "Dinner!"),
    w.pay("paid", "2026-03-05", 700, "Crushing it"),
  );
  expect(getTransaction(w.db, dinner)).toMatchObject({
    type: "regular",
    categoryId: w.of(FOOD),
    categorySource: "provider",
    needsReview: false,
    pair: null,
  });
  expect(getTransaction(w.db, odd)).toMatchObject({
    type: "regular",
    categoryId: null,
    needsReview: true,
  });
  expect(
    listReview(w.db, { limit: 50 }).items.find((item) => item.id === odd)?.why,
  ).toEqual([expect.stringContaining("Choose a category")]);
  // Nothing is known of this one, so it is still a question.
  expect(getTransaction(w.db, other).typeReason).toBe("unpaired-transfer");
  expect(spent(w.db, "2026-03", w.of(FOOD))).toBe(3000);
  matchesDomain(w.db);
  // The user's category holds, and says what the same note is for from now on.
  patchTransaction(w.db, odd, { categoryId: w.of("TRAVEL_FLIGHTS") });
  const again = w.line("2026-03-20", -800);
  w.sync(again);
  w.save(w.pay("paid", "2026-03-19", 800, "crushing it!"));
  expect(getTransaction(w.db, again).categoryId).toBe(w.of("TRAVEL_FLIGHTS"));
  matchesDomain(w.db);
});

test("a transfer to the bank is its payments, each on its own day", () => {
  const w = world();
  const shop = w.line("2026-03-01", -9000, "Blue Heron NYC", "TRAVEL_LODGING");
  const cash = w.line("2026-04-03", 6000);
  w.sync(shop, cash);
  w.save(
    w.pay("received", "2026-03-10", 2000, "Lunch"),
    w.pay("received", "2026-03-30", 4500, "Blue+Heron+-+Alex"),
    w.pay("paid", "2026-04-01", 500, "🍜", "balance"),
    w.pay("cash-out", "2026-04-02", 6000),
  );
  const [food, stay] = [w.of(FOOD), w.of("TRAVEL_LODGING")];
  expect(parts(w.db, cash)).toEqual([
    { cents: 2000, category: food, excluded: 0, date: "2026-03-10" },
    { cents: 4500, category: stay, excluded: 0, date: "2026-03-30" },
    { cents: -500, category: food, excluded: 0, date: "2026-04-01" },
  ]);
  expect(spent(w.db, "2026-03", food)).toBe(-2000);
  expect(spent(w.db, "2026-03", stay)).toBe(4500);
  expect(spent(w.db, "2026-04", food)).toBe(500);
  matchesDomain(w.db);
  const seq = () => w.db.prepare("SELECT seq FROM sync_clock").pluck().get();
  const before = seq();
  w.sync();
  w.sync(shop, cash);
  expect(seq()).toBe(before);
});

test("what doesn't add up is left out, and a lone payment is split only for its month", () => {
  const w = world();
  const [older, whole, late] = [
    w.line("2026-03-06", 5000),
    w.line("2026-03-12", 1000),
    w.line("2026-04-02", 1500),
  ];
  w.sync(older, whole, late);
  w.save(
    w.pay("received", "2026-03-04", 3000, "Lunch"),
    w.pay("cash-out", "2026-03-05", 5000),
    w.pay("received", "2026-03-10", 1000, "Lunch"),
    w.pay("cash-out", "2026-03-11", 1000),
    w.pay("received", "2026-03-31", 1500, "Lunch"),
    w.pay("cash-out", "2026-04-01", 1500),
  );
  const food = w.of(FOOD);
  expect(parts(w.db, older)).toEqual([
    { cents: 3000, category: food, excluded: 0, date: "2026-03-04" },
    { cents: 2000, category: null, excluded: 1, date: null },
  ]);
  expect(getTransaction(w.db, older).needsReview).toBe(false);
  expect(parts(w.db, whole)).toEqual([]);
  expect(getTransaction(w.db, whole).categoryId).toBe(food);
  expect(parts(w.db, late)).toHaveLength(1);
  expect(spent(w.db, "2026-03", food)).toBe(-5500);
  expect(monthTotals(w.db, "2026-04", TODAY).netSpendCents).toBe(0);
  matchesDomain(w.db);
});

function rented(leftOut = false) {
  const w = world();
  const rents = ["2026-01-21", "2026-02-21", "2026-03-21"].map((date) =>
    w.line(date, -200000, "Home Rent", RENT),
  );
  w.sync(...rents);
  const bill = addFromTransaction(w.db, rents[2]!, TODAY).id;
  updateRecurring(
    w.db,
    bill,
    { expectedCreditCents: 80000, ...(leftOut ? { shareLeftOut: true } : {}) },
    TODAY,
  );
  return { ...w, rents, bill };
}

test("a bill's credit is met by the payment inside a transfer, by its day", () => {
  const w = rented();
  const cash = w.line("2026-04-08", 83500);
  w.sync(cash);
  w.save(
    w.pay("received", "2026-03-25", 80000, "for next month"),
    w.pay("received", "2026-03-26", 3500, "Internet"),
    w.pay("cash-out", "2026-04-07", 83500),
  );
  const rent = w.of(RENT);
  expect(spent(w.db, "2026-03", rent)).toBe(120000);
  expect(spent(w.db, "2026-04", rent)).toBe(0);
  expect(
    w.db
      .prepare(
        "SELECT due_date FROM recurring_occurrences WHERE matched_transaction_id=? AND deleted_at IS NULL",
      )
      .pluck()
      .all(cash),
  ).toEqual(["2026-03-22"]);
  // Only the rent is the bill's.
  expect(
    w.db
      .prepare(
        "SELECT amount_cents, recurring FROM v_ledger_lines WHERE transaction_id=? ORDER BY 1",
      )
      .raw()
      .all(cash),
  ).toEqual([
    [3500, 0],
    [80000, 1],
  ]);
  matchesDomain(w.db);
});

test("a share left out of the bill is not taken off twice", () => {
  const w = rented(true);
  const cash = w.line("2026-03-27", 80000);
  w.sync(cash);
  w.save(
    w.pay("received", "2026-03-25", 80000, "Rent"),
    w.pay("cash-out", "2026-03-26", 80000),
  );
  expect(spent(w.db, "2026-03", w.of(RENT))).toBe(120000);
  expect(getRecurring(w.db, w.bill, TODAY)).toBeTruthy();
  matchesDomain(w.db);
});

test("the user picks what a part was for, and their own split is theirs", () => {
  const w = world();
  const [first, second] = [
    w.line("2026-03-06", 5000),
    w.line("2026-03-16", 6000),
  ];
  w.sync(first, second);
  w.save(
    w.pay("received", "2026-03-04", 3000, "Us two"),
    w.pay("received", "2026-03-04", 2000, "Lunch"),
    w.pay("cash-out", "2026-03-05", 5000),
    w.pay("received", "2026-03-14", 4000, "us two!"),
    w.pay("received", "2026-03-14", 2000, "Lunch"),
    w.pay("cash-out", "2026-03-15", 6000),
  );
  const known = (id: string) => linePayment(w.db, getTransaction(w.db, id))!;
  const trip = w.of("TRAVEL_FLIGHTS");
  const pick = (paymentId: string, categoryId: string) =>
    filePart(w.db, first, paymentId, categoryId, TODAY);
  expect(getTransaction(w.db, second).needsReview).toBe(true);
  expect(known(first)).toMatchObject({ filed: true, exact: true });
  const [us, lunch] = known(first).parts;
  pick(us!.id, trip);
  expect(known(first).parts[0]!.categoryId).toBe(trip);
  // The same note follows.
  expect(known(second).parts[0]!.categoryId).toBe(trip);
  expect(getTransaction(w.db, second).needsReview).toBe(false);
  // A pick outlasts the words of the note.
  pick(lunch!.id, trip);
  w.sync(first);
  expect(known(second).parts.map((p) => p.categoryId)).toEqual([trip, trip]);
  expect(() => pick("missing", trip)).toThrow("not part of this");
  expect(() => pick(us!.id, "missing")).toThrow("does not exist");
  matchesDomain(w.db);

  const { batch } = setSplits(w.db, first, [
    { categoryId: null, amountCents: 1000 },
    { categoryId: trip, amountCents: 4000 },
  ]);
  w.sync(first);
  expect(known(first).filed).toBe(false);
  expect(getTransaction(w.db, first).splits).toHaveLength(2);
  expect(() => pick(us!.id, trip)).toThrow("not part of this");
  undoBatch(w.db, batch!);
  expect(known(first).filed).toBe(true);
  expect(parts(w.db, first)).toMatchObject([
    { date: "2026-03-04" },
    { date: "2026-03-04" },
  ]);
  clearSplits(w.db, first);
  w.sync(first);
  expect(getTransaction(w.db, first).splits).toEqual([]);
  matchesDomain(w.db);
});

test("a payment that turns out to be another line takes its split along", () => {
  const w = world();
  const line = w.line("2026-03-06", 5000);
  w.sync(line);
  w.save(
    w.pay("received", "2026-03-04", 3000, "Lunch"),
    w.pay("received", "2026-03-04", 2000, "Coffee"),
    w.pay("cash-out", "2026-03-05", 5000),
  );
  expect(parts(w.db, line)).toHaveLength(2);
  const twin = w.line("2026-03-07", 5000);
  w.sync(twin);
  expect(parts(w.db, line)).toEqual([]);
  expect(getTransaction(w.db, line)).toMatchObject({
    merchant: "Venmo",
    typeReason: "unpaired-transfer",
  });
  matchesDomain(w.db);
});

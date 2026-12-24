// Money paid back over Venmo against what it pays back.
import { expect, test } from "vitest";
import { afterSync } from "../src/after-sync.ts";
import type { Db } from "../src/database.ts";
import { categoryTotals, monthTotals } from "../src/ledger.ts";
import {
  getAccount,
  listAccountGroups,
  listAccounts,
} from "../src/accounts.ts";
import { listBalances, netWorthHistory, netWorthNow } from "../src/balances.ts";
import { VENMO_ACCOUNT } from "../src/payment-sql.ts";
import {
  choosePayment,
  followPick,
  linePayment,
  savePayments,
  settlePayments,
  type NewPayment,
} from "../src/payments.ts";
import {
  addFromTransaction,
  getRecurring,
  updateRecurring,
} from "../src/recurring.ts";
import { listReview } from "../src/review.ts";
import { createRule } from "../src/rules.ts";
import { categoryForPlaid } from "../src/starter.ts";
import {
  getTransaction,
  patchTransaction,
  setSplits,
} from "../src/transactions.ts";
import { start } from "../src/storage.ts";
import { paths, setup, stepsBefore } from "./helpers.ts";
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

/** What the Venmo account holds, oldest first. */
const paid = (db: Db) =>
  db
    .prepare(
      `SELECT id, date, amount_cents AS cents, category_id AS category, excluded,
 merchant, bank_note AS note, type FROM transactions
 WHERE account_id=? AND deleted_at IS NULL ORDER BY date, rowid`,
    )
    .all(VENMO_ACCOUNT) as {
    id: string;
    date: string;
    cents: number;
    category: string | null;
    excluded: number;
    merchant: string;
    note: string | null;
    type: string;
  }[];
const moved = { type: "transfer", needsReview: false, pair: null };
const spent = (db: Db, month: string, category: string | null) =>
  categoryTotals(db, month).get(category) ?? 0;

const RENT = "RENT_AND_UTILITIES_RENT";
const FOOD = "FOOD_AND_DRINK_RESTAURANT";

test("a payment from the bank is the payment, and a transfer that doesn't count", () => {
  const w = world();
  const dinner = w.line("2026-03-05", -3000);
  const other = w.line("2026-03-07", -900);
  // The same size into savings the same week: not the other side of it.
  const own = w.line("2026-03-07", 3000, "Transfer", "TRANSFER_IN", w.savings);
  w.sync(dinner, other, own);
  w.save(
    w.pay("paid", "2026-03-04", 3000, "Dinner!"),
    w.pay("paid", "2026-03-05", 700, "Crushing it"),
  );
  const food = w.of(FOOD);
  const [meal, odd] = paid(w.db);
  expect([meal, odd]).toMatchObject([
    {
      date: "2026-03-04",
      cents: -3000,
      category: food,
      type: "regular",
      merchant: "Venmo · Alex Example",
      note: "Dinner!",
    },
    // It counts though the bank never showed it.
    { cents: -700, category: null, type: "regular" },
  ]);
  expect(getTransaction(w.db, dinner)).toMatchObject({
    ...moved,
    merchant: "Venmo · Transfer",
    bankNote: "Alex Example: Dinner!",
    venmo: { exact: true, parts: [{ transactionId: meal!.id }] },
  });
  expect(getTransaction(w.db, own).pair).toBeNull();
  expect(
    listReview(w.db, { limit: 50 }).items.find((i) => i.id === odd!.id)?.why,
  ).toEqual([expect.stringContaining("Choose a category")]);
  // Nothing is known of this one, so it is still a question.
  expect(getTransaction(w.db, other).typeReason).toBe("unpaired-transfer");
  expect(spent(w.db, "2026-03", food)).toBe(3000);
  expect(monthTotals(w.db, "2026-03", TODAY).netSpendCents).toBe(3700);
  matchesDomain(w.db);
});

test("a cash-out doesn't count, and its payments count on their own days", () => {
  const w = world();
  const shop = w.line("2026-03-01", -9000, "Blue Heron NYC", "TRAVEL_LODGING");
  const cash = w.line("2026-04-03", 6000);
  w.sync(shop, cash);
  const before = [
    w.pay("received", "2026-03-10", 2000, "Lunch"),
    w.pay("received", "2026-03-30", 4500, "Blue+Heron+-+Alex"),
    w.pay("paid", "2026-04-01", 500, "🍜", "balance"),
  ];
  const [food, stay] = [w.of(FOOD), w.of("TRAVEL_LODGING")];
  // They count before the money goes to the bank, and not again after.
  w.save(...before);
  const counted = () => [
    spent(w.db, "2026-03", food),
    spent(w.db, "2026-03", stay),
    spent(w.db, "2026-04", food),
    monthTotals(w.db, "2026-04", TODAY).netSpendCents,
  ];
  expect(counted()).toEqual([-2000, 4500, 500, 500]);
  w.save(w.pay("cash-out", "2026-04-02", 6000));
  expect(counted()).toEqual([-2000, 4500, 500, 500]);
  expect(getTransaction(w.db, cash)).toMatchObject({
    ...moved,
    merchant: "Venmo · Cash out",
    splits: [],
    venmo: {
      exact: true,
      parts: paid(w.db).map((p) => ({ transactionId: p.id })),
    },
  });
  matchesDomain(w.db);
  const seq = () => w.db.prepare("SELECT seq FROM sync_clock").pluck().get();
  const at = seq();
  w.sync();
  w.sync(shop, cash);
  w.sync(...paid(w.db).map((p) => p.id));
  expect(seq()).toBe(at);
});

test("Venmo has no balance, and net worth doesn't ask for one", () => {
  const w = world();
  const worth = () => [
    netWorthNow(w.db),
    netWorthHistory(w.db, { today: TODAY }),
    listAccountGroups(w.db, { includeHidden: true }),
  ];
  const before = worth();
  w.save(w.pay("received", "2026-03-04", 3000, "Lunch"));
  expect(getAccount(w.db, VENMO_ACCOUNT)).toMatchObject({
    displayName: "Venmo",
    balanceCents: null,
    asOf: null,
  });
  expect(worth()).toEqual(before);
  // Its transactions can still be filtered by it.
  expect(listAccounts(w.db, { limit: 100 }).items.map((a) => a.id)).toContain(
    VENMO_ACCOUNT,
  );
});

test("what the user said of a bank line goes to its payment", () => {
  const w = world();
  const [line, split, cash] = [
    w.line("2026-03-05", -3000),
    w.line("2026-03-05", -5000),
    w.line("2026-03-06", 6000),
  ];
  w.sync(line, split, cash);
  const trip = w.of("TRAVEL_FLIGHTS");
  const tag = w.db
    .prepare("INSERT INTO tags(name) VALUES('Trip') RETURNING id")
    .pluck()
    .get() as string;
  patchTransaction(w.db, line, {
    categoryId: trip,
    merchant: "Birthday",
    notes: "Mine",
    tags: [tag],
    type: "regular",
    spreadMonths: 3,
    reviewed: true,
  });
  patchTransaction(w.db, split, { type: "regular" });
  setSplits(w.db, split, [
    { categoryId: trip, amountCents: -1000 },
    { categoryId: null, amountCents: -4000, excluded: true },
  ]);
  patchTransaction(w.db, cash, { excluded: true });
  w.save(
    w.pay("paid", "2026-03-04", 3000, "Dinner"),
    w.pay("paid", "2026-03-04", 5000, "Dinner"),
    w.pay("received", "2026-03-04", 2000, "Dinner"),
    w.pay("received", "2026-03-04", 4000, "Dinner"),
    w.pay("cash-out", "2026-03-05", 6000),
  );
  const [one, two, three, four] = paid(w.db).map((p) =>
    getTransaction(w.db, p.id),
  );
  expect(one).toMatchObject({
    categoryId: trip,
    categorySource: "user",
    merchant: "Birthday",
    bankMerchant: "Venmo · Alex Example",
    notes: "Mine",
    tags: [{ id: tag }],
    spreadMonths: 3,
    reviewed: true,
    type: "regular",
  });
  // Parts saved in one go have no set order.
  expect(
    two!.splits.toSorted((a, b) => b.amountCents - a.amountCents),
  ).toMatchObject([
    { categoryId: trip, amountCents: -1000 },
    { amountCents: -4000, excluded: true },
  ]);
  expect([three, four].map((t) => t!.excluded)).toEqual([true, true]);
  for (const id of [line, split, cash])
    expect(getTransaction(w.db, id)).toMatchObject({ ...moved, splits: [] });
  expect(monthTotals(w.db, "2026-03", TODAY).netSpendCents).toBe(2000);
  matchesDomain(w.db);
  // Said afterwards, the user's word about the line itself holds.
  patchTransaction(w.db, line, { type: "regular" });
  w.sync(line);
  expect(getTransaction(w.db, line).type).toBe("regular");
});

test("a rule can't make a known transfer count", () => {
  const w = world();
  createRule(w.db, {
    name: "Friends",
    conditions: {
      all: [{ field: "merchant", op: "contains", value: "venmo" }],
    },
    actions: { type: "regular" },
  });
  const line = w.line("2026-03-05", -3000);
  w.sync(line);
  expect(
    spent(w.db, "2026-03", null) + spent(w.db, "2026-03", w.of(FOOD)),
  ).toBe(getTransaction(w.db, line).type === "regular" ? 3000 : 0);
  w.save(w.pay("paid", "2026-03-04", 3000, "Dinner"));
  expect(getTransaction(w.db, line).type).toBe("transfer");
  expect(monthTotals(w.db, "2026-03", TODAY).netSpendCents).toBe(3000);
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
const credited = (db: Db) =>
  db
    .prepare(
      `SELECT due_date AS due, matched_transaction_id AS id FROM recurring_occurrences
 WHERE deleted_at IS NULL AND amount_cents>0 AND matched_transaction_id IS NOT NULL`,
    )
    .all();

test("a bill's credit is met by the payment, by its day, and never by the cash-out", () => {
  const w = rented();
  const share = w.pay("received", "2026-03-25", 80000, "for next month");
  w.save(share);
  const rent = w.of(RENT);
  const met = [{ due: "2026-03-22", id: paid(w.db)[0]!.id }];
  expect(credited(w.db)).toEqual(met);
  expect(spent(w.db, "2026-03", rent)).toBe(120000);
  // A cash-out of the same size, the same week.
  const cash = w.line("2026-03-27", 80000);
  w.sync(cash);
  w.save(w.pay("cash-out", "2026-03-26", 80000));
  expect(credited(w.db)).toEqual(met);
  expect(getTransaction(w.db, cash).type).toBe("transfer");
  expect(spent(w.db, "2026-03", rent)).toBe(120000);
  matchesDomain(w.db);
});

test("a credit the bank line had met goes over to the payment", () => {
  const w = rented();
  const cash = w.line("2026-03-23", 80000);
  w.sync(cash);
  expect(credited(w.db)).toEqual([{ due: "2026-03-22", id: cash }]);
  w.save(
    w.pay("received", "2026-03-20", 80000, "Rent"),
    w.pay("cash-out", "2026-03-21", 80000),
  );
  expect(credited(w.db)).toEqual([
    { due: "2026-03-22", id: paid(w.db)[0]!.id },
  ]);
  matchesDomain(w.db);
});

test("a share left out of the bill is not taken off twice", () => {
  const w = rented(true);
  w.save(w.pay("received", "2026-03-25", 80000, "Rent"));
  const [share] = paid(w.db);
  expect(share).toMatchObject({ category: w.of(RENT), excluded: 1 });
  expect(spent(w.db, "2026-03", w.of(RENT))).toBe(120000);
  // It follows the bill, until the user has a say.
  updateRecurring(w.db, w.bill, { shareLeftOut: false }, TODAY);
  w.sync();
  expect(paid(w.db)[0]!.excluded).toBe(0);
  patchTransaction(w.db, share!.id, { excluded: true });
  w.sync();
  expect(paid(w.db)[0]!.excluded).toBe(1);
  expect(getRecurring(w.db, w.bill, TODAY)).toBeTruthy();
  matchesDomain(w.db);
});

test("a category the user picks goes to payments with the same note", () => {
  const w = world();
  w.save(
    w.pay("received", "2026-03-04", 3000, "Us two"),
    w.pay("received", "2026-03-14", 4000, "us two!"),
    w.pay("received", "2026-03-14", 2000, "Lunch"),
  );
  const trip = w.of("TRAVEL_FLIGHTS");
  const [first] = paid(w.db);
  patchTransaction(w.db, first!.id, { categoryId: trip });
  followPick(w.db, [first!.id], TODAY);
  w.save(w.pay("paid", "2026-03-20", 100, "Us two", "balance"));
  expect(paid(w.db).map((p) => p.category)).toEqual([
    trip,
    trip,
    w.of(FOOD),
    trip,
  ]);
  matchesDomain(w.db);
});

test("a line that is none of the payments is a question again, and they still count", () => {
  const w = world();
  const line = w.line("2026-03-06", 5000);
  w.sync(line);
  w.save(
    w.pay("received", "2026-03-04", 5000, "Lunch"),
    w.pay("cash-out", "2026-03-05", 5000),
  );
  choosePayment(w.db, line, null, TODAY);
  expect(getTransaction(w.db, line)).toMatchObject({
    merchant: "Venmo",
    bankNote: null,
    typeReason: "unpaired-transfer",
  });
  expect(linePayment(w.db, getTransaction(w.db, line))).toMatchObject({
    declined: true,
    choices: [{ kind: "cash-out", transactionId: null }],
  });
  expect(monthTotals(w.db, "2026-03", TODAY).netSpendCents).toBe(-5000);
  matchesDomain(w.db);
});

test("an upgrade turns what was split on bank lines into payments, once", () => {
  const p = paths();
  const old = start(p, stepsBefore(15));
  const db = old.db;
  const one = (sql: string, ...values: unknown[]) =>
    db
      .prepare(sql + " RETURNING id")
      .pluck()
      .get(...values) as string;
  const [food, trip, rent] = [FOOD, "TRAVEL_FLIGHTS", RENT].map((key) =>
    categoryForPlaid(db, key)!,
  );
  const account = one("INSERT INTO accounts(kind,name) VALUES('checking','x')");
  const line = (date: string, cents: number, name: string) =>
    one(
      `INSERT INTO transactions(account_id,date,amount_cents,merchant,description,plaid_primary)
 VALUES(?,?,?,?,'VENMO','TRANSFER_IN')`,
      account,
      date,
      cents,
      name,
    );
  let n = 0;
  const pay = (
    kind: string,
    date: string,
    cents: number,
    source = "balance",
    picked: string | null = null,
    note = `Crushing it ${n}`,
  ) =>
    one(
      `INSERT INTO venmo_payments(message_id,kind,person,note,amount_cents,source,at,date,category_id)
 VALUES(?,?,'Alex Example',?,?,?,?,?,?)`,
      `m${++n}`,
      kind,
      note,
      cents,
      source,
      `${date}T12:00:0${n}.000Z`,
      date,
      picked,
    );
  const match = (
    id: string,
    payment: string,
    name: string,
    cat: string | null,
  ) =>
    db
      .prepare(
        "INSERT INTO venmo_matches(transaction_id,payment_id,name,bank_name,category_id) VALUES(?,?,?,'Venmo',?)",
      )
      .run(id, payment, name, cat);
  const direct = line("2026-03-03", -1000, "Venmo · Alex Example");
  match(
    direct,
    pay("paid", "2026-03-02", 1000, "bank"),
    "Venmo · Alex Example",
    food!,
  );
  const mixed = line("2026-03-06", 5000, "Venmo · Cash out");
  const inside = [
    pay("received", "2026-03-03", 3000),
    pay("received", "2026-03-04", 2000, "balance", trip),
  ];
  match(mixed, pay("cash-out", "2026-03-05", 5000), "Venmo · Cash out", null);
  for (const [i, cents] of [3000, 2000].entries())
    db.prepare(
      "INSERT INTO transaction_splits(transaction_id,category_id,amount_cents,date,payment_id) VALUES(?,?,?,'2026-03-03',?)",
    ).run(mixed, [rent, trip][i], cents, inside[i]);
  const whole = line("2026-03-09", 700, "Venmo · Alex Example");
  pay("received", "2026-03-07", 700);
  match(
    whole,
    pay("cash-out", "2026-03-08", 700),
    "Venmo · Alex Example",
    rent!,
  );
  old.db.exec("DROP TABLE scheduled_charges");
  old.close();

  const store = start(p);
  try {
    settlePayments(store.db, TODAY);
    expect(
      paid(store.db).map((t) => [t.date, t.cents, t.category, t.type]),
    ).toEqual([
      ["2026-03-02", -1000, food, "regular"],
      ["2026-03-03", 3000, rent, "regular"],
      ["2026-03-04", 2000, trip, "regular"],
      ["2026-03-07", 700, rent, "regular"],
    ]);
    for (const id of [direct, mixed, whole])
      expect(getTransaction(store.db, id)).toMatchObject({
        ...moved,
        splits: [],
      });
    expect(getTransaction(store.db, whole).merchant).toBe("Venmo · Cash out");
    // The user's pick is still theirs.
    expect(getTransaction(store.db, paid(store.db)[2]!.id).categorySource).toBe(
      "user",
    );
    expect(monthTotals(store.db, "2026-03", TODAY).netSpendCents).toBe(-4700);
    matchesDomain(store.db);
    const rows = JSON.stringify(paid(store.db));
    settlePayments(store.db, TODAY);
    expect(JSON.stringify(paid(store.db))).toBe(rows);
    // Taken back, a line has the bank's own name again.
    choosePayment(store.db, direct, null, TODAY);
    expect(getTransaction(store.db, direct).merchant).toBe("Venmo");
  } finally {
    store.close();
  }
});

test("an upgrade forgets the balance once kept for Venmo, and no other", () => {
  const p = paths();
  const old = start(p, stepsBefore(16));
  const add = (id: string, name: string) => {
    old.db
      .prepare(
        "INSERT INTO accounts(id,kind,name,balance_cents,as_of) VALUES(?,'cash',?,900,'2026-03-01')",
      )
      .run(id, name);
    old.db
      .prepare(
        "INSERT INTO balance_snapshots(account_id,date,balance_cents,estimated) VALUES(?,'2026-03-01',900,1)",
      )
      .run(id);
  };
  const wallet = "00000000-0000-7000-8000-000000000002";
  add(VENMO_ACCOUNT, "Venmo");
  add(wallet, "Wallet");
  old.db.exec("DROP TABLE scheduled_charges");
  old.close();

  const store = start(p);
  try {
    const items = (id: string) => listBalances(store.db, id, {}).items.length;
    expect(getAccount(store.db, VENMO_ACCOUNT)).toMatchObject({
      balanceCents: null,
      asOf: null,
    });
    expect(getAccount(store.db, wallet).balanceCents).toBe(900);
    expect([items(VENMO_ACCOUNT), items(wallet)]).toEqual([0, 1]);
    expect(netWorthNow(store.db).totalCents).toBe(900);
  } finally {
    store.close();
  }
});

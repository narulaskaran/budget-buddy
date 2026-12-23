import { randomUUIDv7 } from "node:crypto";
import { expect, test } from "vitest";
import { readMonthSummary } from "../src/budgets.ts";
import {
  createCategory,
  createGroup,
  deleteCategory,
  mergeCategories,
  updateCategory,
} from "../src/catalog.ts";
import { write, type Db } from "../src/database.ts";
import { VENMO_ACCOUNT } from "../src/payment-sql.ts";
import { savePayments } from "../src/payments.ts";
import { listRecurrings, updateRecurring } from "../src/recurring.ts";
import { createRule } from "../src/rules.ts";
import { search } from "../src/search.ts";
import { categoryForPlaid } from "../src/starter.ts";
import {
  applySync,
  readCursor,
  type SyncAccount,
  type SyncBatch,
  type SyncPage,
  type SyncTransaction,
} from "../src/sync.ts";
import { patchTransaction } from "../src/transactions.ts";
import { setup } from "./helpers.ts";

const TODAY = "2026-03-20";

function connection(db: Db, name = "Demo Bank") {
  return db
    .prepare(
      "INSERT INTO connections(environment,name) VALUES('mock',?) RETURNING id",
    )
    .pluck()
    .get(name) as string;
}

function account(extra: Partial<SyncAccount> = {}): SyncAccount {
  return {
    providerAccountId: "acc-checking",
    name: "Checking",
    mask: "1001",
    kind: "checking",
    currency: "USD",
    balanceCents: 500_000,
    availableCents: 500_000,
    creditLimitCents: null,
    asOf: TODAY,
    ...extra,
  };
}

function tx(id: string, extra: Partial<SyncTransaction> = {}): SyncTransaction {
  return {
    providerId: id,
    providerAccountId: "acc-checking",
    date: TODAY,
    amountCents: -4200,
    merchant: "Neighborhood Bistro",
    description: "NEIGHBORHOOD BISTRO POS",
    pending: false,
    pendingProviderId: null,
    plaidPrimary: "FOOD_AND_DRINK",
    plaidDetailed: "FOOD_AND_DRINK_RESTAURANT",
    raw: { transaction_id: id },
    ...extra,
  };
}

function page(extra: Partial<SyncPage> = {}): SyncPage {
  return {
    added: [],
    modified: [],
    removed: [],
    nextCursor: "c1",
    hasMore: false,
    history: "historicalComplete",
    ...extra,
  };
}

function batch(
  connectionId: string,
  pages: SyncPage[],
  extra: Partial<SyncBatch> = {},
): SyncBatch {
  return {
    connectionId,
    startCursor: extra.startCursor ?? null,
    pages,
    accounts: extra.accounts ?? [account()],
    securities: extra.securities ?? [],
    holdings: extra.holdings ?? [],
    investments: extra.investments ?? [],
    status: extra.status ?? {
      institutionId: "ins_mock",
      institutionName: "Demo Bank",
      consentExpiresAt: null,
      error: null,
    },
    today: extra.today ?? TODAY,
  };
}

const clockSeq = (db: Db) =>
  db.prepare("SELECT seq FROM sync_clock").pluck().get() as number;

test("sync runs bank categories, rules, recurring bills, then types in one transaction", () => {
  const { db } = setup();
  const conn = connection(db);
  const streaming = categoryForPlaid(db, "ENTERTAINMENT_TV_AND_MOVIES")!;
  const group = createGroup(db, { name: "Custom" });
  const custom = createCategory(db, { groupId: group.id, name: "Media" });

  // Rule renames merchant and overrides category after bank mapping.
  createRule(db, {
    name: "Normalise stream",
    conditions: {
      all: [{ field: "description", op: "contains", value: "STREAMBOX" }],
    },
    actions: { merchant: "StreamBox", categoryId: custom.id },
  });

  applySync(
    db,
    batch(conn, [
      page({
        added: [
          tx("s1", {
            date: "2026-01-06",
            amountCents: -1599,
            merchant: "STREAMBOX #101",
            description: "STREAMBOX MONTHLY 01",
            plaidPrimary: "ENTERTAINMENT",
            plaidDetailed: "ENTERTAINMENT_TV_AND_MOVIES",
          }),
          tx("s2", {
            date: "2026-02-06",
            amountCents: -1599,
            merchant: "STREAMBOX #102",
            description: "STREAMBOX MONTHLY 02",
            plaidPrimary: "ENTERTAINMENT",
            plaidDetailed: "ENTERTAINMENT_TV_AND_MOVIES",
          }),
          tx("s3", {
            date: "2026-03-06",
            amountCents: -1599,
            merchant: "STREAMBOX #103",
            description: "STREAMBOX MONTHLY 03",
            plaidPrimary: "ENTERTAINMENT",
            plaidDetailed: "ENTERTAINMENT_TV_AND_MOVIES",
          }),
          // Ordinary purchase without rule gets bank category.
          tx("p1", {
            date: "2026-03-10",
            amountCents: -999,
            merchant: "Movie Rental",
            description: "MOVIE RENTAL",
            plaidPrimary: "ENTERTAINMENT",
            plaidDetailed: "ENTERTAINMENT_TV_AND_MOVIES",
          }),
        ],
      }),
    ]),
  );

  // Ordinary row got bank category.
  const rental = db
    .prepare(
      "SELECT category_id, category_source FROM transactions WHERE merchant='Movie Rental'",
    )
    .get() as { category_id: string | null; category_source: string };
  expect(rental).toEqual({
    category_id: streaming,
    category_source: "provider",
  });

  // Rule ran after bank mapping, then recurring detected under rule's merchant and got rule's category.
  const bills = listRecurrings(db, { limit: 20 }, TODAY).items;
  expect(bills).toHaveLength(1);
  expect(bills[0]).toMatchObject({
    merchant: "StreamBox",
    decision: "confirmed",
    categoryId: custom.id,
  });

  // Types ran after recurring so charges are typed as recurring.
  const reasons = db
    .prepare(
      "SELECT type, type_reason FROM transactions WHERE merchant='StreamBox'",
    )
    .all() as { type: string; type_reason: string }[];
  expect(reasons).toEqual([
    { type: "regular", type_reason: "recurring" },
    { type: "regular", type_reason: "recurring" },
    { type: "regular", type_reason: "recurring" },
  ]);
});

test("user and rule categories are never replaced; bank category changes move only bank-owned rows", () => {
  const { db } = setup();
  const conn = connection(db);
  const dining = categoryForPlaid(db, "FOOD_AND_DRINK_RESTAURANT")!;
  const coffee = categoryForPlaid(db, "FOOD_AND_DRINK_COFFEE")!;
  const groceries = categoryForPlaid(db, "FOOD_AND_DRINK_GROCERIES")!;

  createRule(db, {
    name: "Rule coffee",
    conditions: { all: [{ field: "merchant", op: "eq", value: "Rule Cafe" }] },
    actions: { categoryId: coffee },
  });

  applySync(
    db,
    batch(conn, [
      page({
        added: [
          tx("bank-row", { merchant: "Bank Cafe" }),
          tx("user-row", { merchant: "User Cafe" }),
          tx("rule-row", { merchant: "Rule Cafe" }),
        ],
        nextCursor: "c1",
      }),
    ]),
  );

  const idOf = (merchant: string) =>
    db
      .prepare("SELECT id FROM transactions WHERE merchant=?")
      .pluck()
      .get(merchant) as string;
  patchTransaction(db, idOf("User Cafe"), { categoryId: groceries });

  // Bank recategorises all three to FOOD_AND_DRINK_COFFEE (or groceries for rule-row).
  applySync(
    db,
    batch(
      conn,
      [
        page({
          modified: [
            tx("bank-row", {
              merchant: "Bank Cafe",
              plaidDetailed: "FOOD_AND_DRINK_COFFEE",
            }),
            tx("user-row", {
              merchant: "User Cafe",
              plaidDetailed: "FOOD_AND_DRINK_COFFEE",
            }),
            tx("rule-row", {
              merchant: "Rule Cafe",
              plaidDetailed: "FOOD_AND_DRINK_GROCERIES",
            }),
          ],
          nextCursor: "c2",
        }),
      ],
      { startCursor: "c1" },
    ),
  );

  const catOf = (merchant: string) =>
    db
      .prepare(
        "SELECT category_id, category_source FROM transactions WHERE merchant=?",
      )
      .get(merchant);
  expect(catOf("Bank Cafe")).toEqual({
    category_id: coffee,
    category_source: "provider",
  });
  expect(catOf("User Cafe")).toEqual({
    category_id: groceries,
    category_source: "user",
  });
  expect(catOf("Rule Cafe")).toEqual({
    category_id: coffee,
    category_source: "rule",
  });

  // Unknown bank category clears bank-owned row back to uncategorized.
  applySync(
    db,
    batch(
      conn,
      [
        page({
          modified: [
            tx("bank-row", {
              merchant: "Bank Cafe",
              plaidPrimary: "UNKNOWN",
              plaidDetailed: "UNKNOWN_DETAIL",
            }),
          ],
          nextCursor: "c3",
        }),
      ],
      { startCursor: "c2" },
    ),
  );
  expect(catOf("Bank Cafe")).toEqual({
    category_id: null,
    category_source: "none",
  });

  // Agent-set category and split rows are never replaced by the bank.
  const agentRowId = idOf("Bank Cafe");
  db.prepare(
    "UPDATE transactions SET category_id=?, category_source='agent' WHERE id=?",
  ).run(dining, agentRowId);
  applySync(
    db,
    batch(
      conn,
      [
        page({
          modified: [
            tx("bank-row", {
              merchant: "Bank Cafe",
              plaidPrimary: "FOOD_AND_DRINK",
              plaidDetailed: "FOOD_AND_DRINK_COFFEE",
            }),
          ],
          nextCursor: "c4",
        }),
      ],
      { startCursor: "c3" },
    ),
  );
  expect(catOf("Bank Cafe")).toEqual({
    category_id: dining,
    category_source: "agent",
  });
});

test("deleting, merging or remapping a category affects new synced rows", () => {
  const { db } = setup();
  const conn = connection(db);
  const groceries = categoryForPlaid(db, "FOOD_AND_DRINK_GROCERIES")!;
  const coffee = categoryForPlaid(db, "FOOD_AND_DRINK_COFFEE")!;
  const dining = categoryForPlaid(db, "FOOD_AND_DRINK_RESTAURANT")!;
  const gas = categoryForPlaid(db, "TRANSPORTATION_GAS")!;

  // 1. Delete unused category -> new rows stay uncategorized.
  deleteCategory(db, groceries, undefined);
  // 2. Merge coffee into dining -> new coffee rows go to dining.
  mergeCategories(db, coffee, dining, undefined, TODAY);
  // 3. Remap TRANSPORTATION_GAS -> dining.
  db.prepare(
    "UPDATE category_provider_keys SET category_id=? WHERE provider_key='TRANSPORTATION_GAS' AND deleted_at IS NULL",
  ).run(dining);

  applySync(
    db,
    batch(conn, [
      page({
        added: [
          tx("g1", {
            merchant: "Market",
            plaidPrimary: "FOOD_AND_DRINK",
            plaidDetailed: "FOOD_AND_DRINK_GROCERIES",
          }),
          tx("c1", {
            merchant: "Roaster",
            plaidPrimary: "FOOD_AND_DRINK",
            plaidDetailed: "FOOD_AND_DRINK_COFFEE",
          }),
          tx("f1", {
            merchant: "Fuel",
            plaidPrimary: "TRANSPORTATION",
            plaidDetailed: "TRANSPORTATION_GAS",
          }),
        ],
      }),
    ]),
  );

  const catOf = (merchant: string) =>
    db
      .prepare(
        "SELECT category_id, category_source FROM transactions WHERE merchant=?",
      )
      .get(merchant);
  expect(catOf("Market")).toEqual({
    category_id: null,
    category_source: "none",
  });
  expect(catOf("Roaster")).toEqual({
    category_id: dining,
    category_source: "provider",
  });
  expect(catOf("Fuel")).toEqual({
    category_id: dining,
    category_source: "provider",
  });
  expect(gas).toBeTruthy();
});

test("updateBankFields writes bank_merchant when renamed and saves a changed bank description", () => {
  const { db } = setup();
  const conn = connection(db);
  const dining = categoryForPlaid(db, "FOOD_AND_DRINK_RESTAURANT")!;
  const coffee = categoryForPlaid(db, "FOOD_AND_DRINK_COFFEE")!;

  createRule(db, {
    name: "Rename rule",
    conditions: {
      all: [{ field: "merchant", op: "eq", value: "OLD RULE BANK" }],
    },
    actions: { merchant: "My Rule Name" },
  });
  createRule(db, {
    name: "Description rule",
    conditions: {
      all: [{ field: "description", op: "contains", value: "ESPRESSO BAR" }],
    },
    actions: { categoryId: coffee },
  });

  applySync(
    db,
    batch(conn, [
      page({
        added: [
          tx("u1", {
            merchant: "OLD USER BANK",
            description: "INITIAL DESC",
          }),
          tx("r1", {
            merchant: "OLD RULE BANK",
            description: "RULE DESC",
          }),
        ],
        nextCursor: "c1",
      }),
    ]),
  );

  const userTxId = db
    .prepare("SELECT id FROM transactions WHERE description='INITIAL DESC'")
    .pluck()
    .get() as string;
  patchTransaction(db, userTxId, { merchant: "My User Name" });

  applySync(
    db,
    batch(
      conn,
      [
        page({
          modified: [
            tx("u1", {
              merchant: "NEW USER BANK",
              description: "UPDATED ESPRESSO BAR DESC",
            }),
            tx("r1", {
              merchant: "NEW RULE BANK",
              description: "RULE DESC",
            }),
          ],
          nextCursor: "c2",
        }),
      ],
      { startCursor: "c1" },
    ),
  );

  // User-renamed row kept merchant, updated bank_merchant and description, triggered description rule & FTS5.
  const userRow = db
    .prepare(
      "SELECT merchant, merchant_source, bank_merchant, description, category_id, category_source FROM transactions WHERE id=?",
    )
    .get(userTxId);
  expect(userRow).toEqual({
    merchant: "My User Name",
    merchant_source: "user",
    bank_merchant: "NEW USER BANK",
    description: "UPDATED ESPRESSO BAR DESC",
    category_id: coffee,
    category_source: "rule",
  });
  expect(search(db, "espresso").ids).toContain(userTxId);
  expect(search(db, "INITIAL").ids).not.toContain(userTxId);

  // Clearing user rename falls back to the NEW bank merchant!
  patchTransaction(db, userTxId, { merchant: null });
  expect(
    db
      .prepare("SELECT merchant FROM transactions WHERE id=?")
      .pluck()
      .get(userTxId),
  ).toBe("NEW USER BANK");

  // Rule-renamed row saw the new bank_merchant no longer matches and reverted to it.
  const ruleRow = db
    .prepare(
      "SELECT merchant, merchant_source FROM transactions WHERE description='RULE DESC'",
    )
    .get();
  expect(ruleRow).toEqual({
    merchant: "NEW RULE BANK",
    merchant_source: "provider",
  });

  // Direct SQL description edits outside sync are still forbidden!
  expect(() =>
    db
      .prepare("UPDATE transactions SET description='hacked' WHERE id=?")
      .run(userTxId),
  ).toThrow("Original description is immutable");
  expect(dining).toBeTruthy();
});

test("a pending line named after its payment is still found by the bank's own name", () => {
  const { db } = setup();
  const conn = connection(db);
  const venmo = { merchant: "Venmo", description: "VENMO PAYMENT" };
  applySync(
    db,
    batch(conn, [page({ added: [tx("p1", { pending: true, ...venmo })] })]),
  );
  savePayments(
    db,
    {
      payments: [
        {
          messageId: "m1",
          paymentId: "4001",
          kind: "paid",
          person: "Alex Example",
          note: "Dinner",
          amountCents: 4200,
          from: "bank",
          at: TODAY + "T12:00:00.000Z",
          date: TODAY,
        },
      ],
      unsigned: 0,
      readTo: null,
    },
    TODAY,
  );
  const shown = () =>
    db
      .prepare(
        "SELECT merchant, bank_note AS note, notes FROM transactions WHERE deleted_at IS NULL AND account_id<>?",
      )
      .all(VENMO_ACCOUNT);
  expect(shown()).toEqual([
    {
      merchant: "Venmo · Transfer",
      note: "Alex Example: Dinner",
      notes: null,
    },
  ]);
  const id = db
    .prepare("SELECT id FROM transactions WHERE account_id<>?")
    .pluck()
    .get(VENMO_ACCOUNT) as string;
  patchTransaction(db, id, { notes: "Ours" });
  // The bank does not say which pending line this was.
  applySync(
    db,
    batch(
      conn,
      [
        page({
          added: [tx("t1", venmo)],
          removed: [{ providerId: "p1", providerAccountId: "acc-checking" }],
          nextCursor: "c2",
        }),
      ],
      { startCursor: "c1" },
    ),
  );
  expect(shown()).toEqual([
    {
      merchant: "Venmo · Transfer",
      note: "Alex Example: Dinner",
      notes: "Ours",
    },
  ]);
});

test("pending to posted keeps user edits through bank categories and rules", () => {
  const { db } = setup();
  const conn = connection(db);
  const groceries = categoryForPlaid(db, "FOOD_AND_DRINK_GROCERIES")!;
  const coffee = categoryForPlaid(db, "FOOD_AND_DRINK_COFFEE")!;

  createRule(db, {
    name: "Always coffee",
    conditions: {
      all: [{ field: "merchant", op: "contains", value: "bistro" }],
    },
    actions: { categoryId: coffee, note: "rule note", reviewed: true },
  });

  applySync(
    db,
    batch(conn, [
      page({
        added: [tx("p1", { pending: true, merchant: "Corner Bistro" })],
        nextCursor: "c1",
      }),
    ]),
  );
  const pendingId = db
    .prepare("SELECT id FROM transactions WHERE pending=1")
    .pluck()
    .get() as string;
  patchTransaction(db, pendingId, {
    categoryId: groceries,
    merchant: "Favorite Bistro",
    notes: "user note",
  });

  applySync(
    db,
    batch(
      conn,
      [
        page({
          removed: [{ providerId: "p1", providerAccountId: "acc-checking" }],
          added: [
            tx("q1", {
              pending: false,
              pendingProviderId: "p1",
              amountCents: -5000,
              merchant: "CORNER BISTRO POSTED",
              plaidDetailed: "FOOD_AND_DRINK_RESTAURANT",
            }),
          ],
          nextCursor: "c2",
        }),
      ],
      { startCursor: "c1" },
    ),
  );

  const posted = db
    .prepare(
      `SELECT merchant, merchant_source, bank_merchant, category_id, category_source,
       notes, notes_source, reviewed, reviewed_source
       FROM transactions WHERE pending=0 AND deleted_at IS NULL`,
    )
    .get();
  expect(posted).toEqual({
    merchant: "Favorite Bistro",
    merchant_source: "user",
    bank_merchant: "CORNER BISTRO POSTED",
    category_id: groceries,
    category_source: "user",
    notes: "user note",
    notes_source: "user",
    reviewed: 1,
    reviewed_source: "rule",
  });
});

test("detected bill gets its charges' category, excluded bill is not counted as still to come, and recurring income stays income", () => {
  const { db } = setup();
  const conn = connection(db);
  const insurance = categoryForPlaid(db, "GENERAL_SERVICES_INSURANCE")!;

  applySync(
    db,
    batch(conn, [
      page({
        added: [
          tx("i1", {
            date: "2026-01-25",
            amountCents: -2500,
            merchant: "Renters Insurance",
            description: "RENTERS INSURANCE",
            plaidPrimary: "GENERAL_SERVICES",
            plaidDetailed: "GENERAL_SERVICES_INSURANCE",
          }),
          tx("i2", {
            date: "2026-02-25",
            amountCents: -2500,
            merchant: "Renters Insurance",
            description: "RENTERS INSURANCE",
            plaidPrimary: "GENERAL_SERVICES",
            plaidDetailed: "GENERAL_SERVICES_INSURANCE",
          }),
          tx("i3", {
            date: "2026-03-05",
            amountCents: -2500,
            merchant: "Renters Insurance",
            description: "RENTERS INSURANCE",
            plaidPrimary: "GENERAL_SERVICES",
            plaidDetailed: "GENERAL_SERVICES_INSURANCE",
          }),
          // Clear monthly bill due on the 25th (still to come on 2026-03-20).
          tx("u1", {
            date: "2025-12-25",
            amountCents: -8000,
            merchant: "Cable Co",
            description: "CABLE CO",
            plaidPrimary: "RENT_AND_UTILITIES",
            plaidDetailed: "RENT_AND_UTILITIES_INTERNET_AND_CABLE",
          }),
          tx("u2", {
            date: "2026-01-25",
            amountCents: -8000,
            merchant: "Cable Co",
            description: "CABLE CO",
            plaidPrimary: "RENT_AND_UTILITIES",
            plaidDetailed: "RENT_AND_UTILITIES_INTERNET_AND_CABLE",
          }),
          tx("u3", {
            date: "2026-02-25",
            amountCents: -8000,
            merchant: "Cable Co",
            description: "CABLE CO",
            plaidPrimary: "RENT_AND_UTILITIES",
            plaidDetailed: "RENT_AND_UTILITIES_INTERNET_AND_CABLE",
          }),
          // Clear recurring income (paycheck) — must stay type='income' and never distort Rr or netSpend.
          tx("pay1", {
            date: "2026-01-15",
            amountCents: 200_000,
            merchant: "Employer Payroll",
            description: "EMPLOYER PAYROLL",
            plaidPrimary: "INCOME",
            plaidDetailed: "INCOME_WAGES",
          }),
          tx("pay2", {
            date: "2026-02-15",
            amountCents: 200_000,
            merchant: "Employer Payroll",
            description: "EMPLOYER PAYROLL",
            plaidPrimary: "INCOME",
            plaidDetailed: "INCOME_WAGES",
          }),
          tx("pay3", {
            date: "2026-03-15",
            amountCents: 200_000,
            merchant: "Employer Payroll",
            description: "EMPLOYER PAYROLL",
            plaidPrimary: "INCOME",
            plaidDetailed: "INCOME_WAGES",
          }),
        ],
      }),
    ]),
  );

  const internet = categoryForPlaid(
    db,
    "RENT_AND_UTILITIES_INTERNET_AND_CABLE",
  )!;
  const bills = listRecurrings(db, { limit: 20 }, TODAY).items;
  const cable = bills.find((b) => b.merchant === "Cable Co");
  expect(cable?.categoryId).toBe(internet);

  // Before excluding internet, Cable Co ($80) is expected in March.
  const before = readMonthSummary(db, "2026-03", TODAY);
  expect(before.recurringExpectedCents).toBe(8000);

  // Paycheck stayed income (not negative spending!).
  const payTypes = db
    .prepare(
      "SELECT type, type_reason FROM transactions WHERE merchant='Employer Payroll'",
    )
    .all();
  expect(payTypes).toEqual([
    { type: "income", type_reason: "income" },
    { type: "income", type_reason: "income" },
    { type: "income", type_reason: "income" },
  ]);

  // Excluding the category removes its expected bill from Rr.
  updateCategory(db, internet, { excluded: true });
  const after = readMonthSummary(db, "2026-03", TODAY);
  expect(after.recurringExpectedCents).toBe(0);

  // User-chosen category on a bill survives a later sync.
  updateRecurring(db, cable!.id, { categoryId: insurance }, TODAY);
  applySync(
    db,
    batch(
      conn,
      [
        page({
          added: [
            tx("u4", {
              date: "2026-03-25",
              amountCents: -8000,
              merchant: "Cable Co",
              description: "CABLE CO",
              plaidPrimary: "RENT_AND_UTILITIES",
              plaidDetailed: "RENT_AND_UTILITIES_INTERNET_AND_CABLE",
            }),
          ],
          nextCursor: "c2",
        }),
      ],
      { startCursor: "c1", today: "2026-03-26" },
    ),
  );
  expect(
    listRecurrings(db, { limit: 20 }, "2026-03-26").items.find(
      (b) => b.id === cable!.id,
    )?.categoryId,
  ).toBe(insurance);
});

test("a replayed sync writes nothing: no audit rows and no new sync_seq", () => {
  const { db } = setup();
  const conn = connection(db);
  const groceries = categoryForPlaid(db, "FOOD_AND_DRINK_GROCERIES")!;
  createRule(db, {
    name: "Grocer rule",
    conditions: { all: [{ field: "merchant", op: "eq", value: "Fresh Mart" }] },
    actions: { categoryId: groceries, note: "weekly" },
  });

  const rows = [
    tx("a1", {
      date: "2026-01-05",
      amountCents: -7200,
      merchant: "Internet Provider",
      description: "INTERNET PROVIDER",
      plaidPrimary: "RENT_AND_UTILITIES",
      plaidDetailed: "RENT_AND_UTILITIES_INTERNET_AND_CABLE",
    }),
    tx("a2", {
      date: "2026-02-05",
      amountCents: -7200,
      merchant: "Internet Provider",
      description: "INTERNET PROVIDER",
      plaidPrimary: "RENT_AND_UTILITIES",
      plaidDetailed: "RENT_AND_UTILITIES_INTERNET_AND_CABLE",
    }),
    tx("a3", {
      date: "2026-03-05",
      amountCents: -7200,
      merchant: "Internet Provider",
      description: "INTERNET PROVIDER",
      plaidPrimary: "RENT_AND_UTILITIES",
      plaidDetailed: "RENT_AND_UTILITIES_INTERNET_AND_CABLE",
    }),
    tx("m1", {
      date: "2026-03-10",
      amountCents: -5500,
      merchant: "Fresh Mart",
      description: "FRESH MART",
    }),
  ];

  applySync(db, batch(conn, [page({ added: rows, nextCursor: "c1" })]));

  const seqBefore = clockSeq(db);
  const auditsBefore = db
    .prepare("SELECT count(*) FROM audit_log")
    .pluck()
    .get();
  const batchesBefore = db
    .prepare("SELECT count(*) FROM audit_batches")
    .pluck()
    .get();

  // Replay with exact same rows in added, then in modified, then an empty page.
  applySync(
    db,
    batch(conn, [page({ added: rows, nextCursor: "c1" })], {
      startCursor: "c1",
    }),
  );
  applySync(
    db,
    batch(conn, [page({ modified: rows, nextCursor: "c1" })], {
      startCursor: "c1",
    }),
  );
  applySync(
    db,
    batch(conn, [page({ nextCursor: "c1" })], {
      startCursor: "c1",
    }),
  );

  expect(clockSeq(db)).toBe(seqBefore);
  expect(db.prepare("SELECT count(*) FROM audit_log").pluck().get()).toBe(
    auditsBefore,
  );
  expect(db.prepare("SELECT count(*) FROM audit_batches").pluck().get()).toBe(
    batchesBefore,
  );
});

test("a failure in any after-sync step rolls back the entire sync with no half state", () => {
  for (const failAt of [
    "categories",
    "rules",
    "recurring",
    "retype",
  ] as const) {
    const { db } = setup();
    const conn = connection(db);
    const seqBefore = clockSeq(db);
    expect(() =>
      applySync(
        db,
        batch(conn, [page({ added: [tx("x1")], nextCursor: "c1" })]),
        (step) => {
          if (step === failAt) throw new Error(`boom at ${failAt}`);
        },
      ),
    ).toThrow(`boom at ${failAt}`);
    expect(db.prepare("SELECT count(*) FROM transactions").pluck().get()).toBe(
      0,
    );
    expect(db.prepare("SELECT count(*) FROM recurrings").pluck().get()).toBe(0);
    expect(readCursor(db, conn).cursor).toBeNull();
    expect(clockSeq(db)).toBe(seqBefore);
  }
});

test("100 new rows among 100,000 take under 500 ms", () => {
  const { db } = setup();
  const conn = connection(db);
  const acc = account();
  applySync(db, batch(conn, [page({ nextCursor: "c0" })], { accounts: [acc] }));
  const accId = db.prepare("SELECT id FROM accounts").pluck().get() as string;
  const groceries = categoryForPlaid(db, "FOOD_AND_DRINK_GROCERIES")!;
  const tagId = db
    .prepare("INSERT INTO tags(name) VALUES('bulk') RETURNING id")
    .pluck()
    .get() as string;

  for (let i = 0; i < 20; i++) {
    createRule(db, {
      name: `rule ${i}`,
      conditions: {
        all: [{ field: "merchant", op: "eq", value: `Merchant ${i}` }],
      },
      actions:
        i % 2 ? { categoryId: groceries } : { tags: [tagId], note: `n${i}` },
    });
  }

  // Seed 100,000 rows: one very busy merchant (25,000 rows) + many equal amounts.
  const insertProv = db.prepare(
    "INSERT INTO provider_transactions(id,connection_id,provider_id,payload) VALUES(?,?,?,?)",
  );
  const insertTx = db.prepare(
    `INSERT INTO transactions(id,account_id,date,amount_cents,description,merchant,
      pending,plaid_primary,plaid_detailed,category_id,category_source,type,type_reason,pair_candidate)
     VALUES(?,?,?,?,?,?,0,'FOOD_AND_DRINK','FOOD_AND_DRINK_RESTAURANT',?,'provider','regular','default',0)`,
  );
  const insertLink = db.prepare(
    "INSERT INTO transaction_provider_links(transaction_id,provider_transaction_id) VALUES(?,?)",
  );
  const dining = categoryForPlaid(db, "FOOD_AND_DRINK_RESTAURANT")!;

  write(db, () => {
    for (let i = 0; i < 100_000; i++) {
      const txId = randomUUIDv7();
      const provId = randomUUIDv7();
      const merchant = i % 4 === 0 ? "Busy Market" : `Merchant ${i % 500}`;
      const month = String((i % 12) + 1).padStart(2, "0");
      const day = String((i % 28) + 1).padStart(2, "0");
      const amount = i % 3 === 0 ? -2500 : -(100 + (i % 5000));
      insertProv.run(provId, conn, `hist-${i}`, "{}");
      insertTx.run(
        txId,
        accId,
        `2025-${month}-${day}`,
        amount,
        `CARD ${i} ${merchant}`,
        merchant,
        dining,
      );
      insertLink.run(txId, provId);
    }
    db.prepare("DELETE FROM typing_queue").run();
  });

  // Sync 100 new rows touching normal merchants, equal amounts, rule matches, and the busy merchant.
  const fresh: SyncTransaction[] = Array.from({ length: 100 }, (_, i) =>
    tx(`new-${i}`, {
      date: `2026-03-${String((i % 20) + 1).padStart(2, "0")}`,
      amountCents: i % 3 === 0 ? -2500 : -(500 + i * 10),
      merchant: i === 0 ? "Busy Market" : `Merchant ${i % 40}`,
      description: `NEW CARD ${i}`,
      plaidPrimary: "FOOD_AND_DRINK",
      plaidDetailed:
        i % 2 === 0 ? "FOOD_AND_DRINK_GROCERIES" : "FOOD_AND_DRINK_COFFEE",
    }),
  );

  const started = performance.now();
  applySync(
    db,
    batch(conn, [page({ added: fresh, nextCursor: "c1" })], {
      startCursor: "c0",
      accounts: [acc],
    }),
  );
  const tookMs = performance.now() - started;
  console.log(`100 new rows among 100,000: ${tookMs.toFixed(1)} ms`);
  // GitHub's slowest machines take about 500 ms even with nothing beside this.
  expect(tookMs).toBeLessThan(process.env.GITHUB_ACTIONS ? 1000 : 500);
  expect(
    db
      .prepare(
        "SELECT count(*) FROM transactions WHERE date>='2026-03-01' AND category_id IS NOT NULL AND type='regular'",
      )
      .pluck()
      .get(),
  ).toBe(100);
}, 120_000);

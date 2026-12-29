import { spawn } from "node:child_process";
import { randomUUIDv7 } from "node:crypto";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { listReview, reviewCount } from "../src/review.ts";
import { search } from "../src/search.ts";
import { patchTransaction } from "../src/transactions.ts";
import { retype } from "../src/typing.ts";
import {
  applySync,
  readCursor,
  reducePages,
  type SyncBatch,
  type SyncPage,
  type SyncTransaction,
} from "../src/sync.ts";
import { setup } from "./helpers.ts";

const TODAY = "2026-12-22";

function connection(db: ReturnType<typeof setup>["db"]) {
  return db
    .prepare(
      "INSERT INTO connections(environment,name) VALUES('mock','Demo Bank') RETURNING id",
    )
    .pluck()
    .get() as string;
}

function tx(id: string, extra: Partial<SyncTransaction> = {}): SyncTransaction {
  return {
    providerId: id,
    providerAccountId: "acc-card",
    date: TODAY,
    amountCents: -4200,
    merchant: "Neighborhood Bistro",
    description: "NEIGHBORHOOD BISTRO",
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
    accounts: extra.accounts ?? [
      {
        providerAccountId: "acc-card",
        name: "Everyday card",
        mask: "3103",
        kind: "credit",
        currency: "USD",
        balanceCents: -4200,
        availableCents: 1000,
        creditLimitCents: 800000,
        asOf: TODAY,
      },
    ],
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

describe("reducePages", () => {
  test("applies pages in order so a later removal wins", () => {
    const reduced = reducePages([
      page({
        added: [tx("p1", { pending: true })],
        nextCursor: "a",
        hasMore: true,
      }),
      page({
        removed: [{ providerId: "p1", providerAccountId: "acc-card" }],
        added: [tx("q1", { amountCents: -5000, pendingProviderId: "p1" })],
        nextCursor: "b",
      }),
    ]);
    expect(reduced.added.map((row) => row.providerId)).toEqual(["q1"]);
    expect(reduced.removed.map((row) => row.providerId)).toEqual(["p1"]);
    expect(reduced.nextCursor).toBe("b");
  });

  test("keeps an empty cursor to pass back", () => {
    expect(
      reducePages([page({ nextCursor: "", history: "notReady", added: [] })])
        .nextCursor,
    ).toBe("");
  });
});

test("rejects fractional cents, bad dates and duplicate ids", () => {
  const { db } = setup();
  const id = connection(db);
  expect(() =>
    applySync(
      db,
      batch(id, [page({ added: [tx("a", { amountCents: -42.5 as never })] })]),
    ),
  ).toThrow("whole cents");
  expect(() =>
    applySync(
      db,
      batch(id, [page({ added: [tx("a", { date: "2026-02-30" })] })]),
    ),
  ).toThrow("calendar date");
  expect(() =>
    applySync(
      db,
      batch(id, [
        page({
          added: [tx("a"), tx("a")],
        }),
      ]),
    ),
  ).not.toThrow();
  expect(db.prepare("SELECT count(*) FROM transactions").pluck().get()).toBe(1);
});

test("replay and a stale cursor leave the books unchanged", () => {
  const { db } = setup();
  const id = connection(db);
  const first = batch(id, [page({ added: [tx("a")] })]);
  applySync(db, first);
  const cursor = readCursor(db, id).cursor;
  const count = db.prepare("SELECT count(*) FROM transactions").pluck().get();
  applySync(
    db,
    batch(id, [page({ added: [tx("a")], nextCursor: cursor! })], {
      startCursor: cursor,
    }),
  );
  expect(db.prepare("SELECT count(*) FROM transactions").pluck().get()).toBe(
    count,
  );
  expect(() => applySync(db, first)).toThrow("cursor");
  expect(readCursor(db, id).cursor).toBe(cursor);
});

test.each([
  {
    outcome: "posts for more",
    change: {
      added: [tx("q1", { amountCents: -5000, pendingProviderId: "p1" })],
    },
    expected: [-5000],
  },
  {
    outcome: "posts for less",
    change: {
      added: [tx("q1", { amountCents: -1500, pendingProviderId: "p1" })],
    },
    expected: [-1500],
  },
  {
    outcome: "posts under the same ID",
    change: { modified: [tx("p1", { amountCents: -5000 })] },
    expected: [-5000],
  },
  {
    outcome: "is removed without posting",
    change: { removed: [{ providerId: "p1", providerAccountId: "acc-card" }] },
    expected: [],
  },
])(
  "spending follows a pending charge that changes amount and $outcome",
  ({ change, expected }) => {
    const { db } = setup();
    const id = connection(db);
    const spending = db
      .prepare(
        "SELECT amount_cents FROM v_ledger_lines WHERE counts_as_spending=1",
      )
      .pluck();

    applySync(db, batch(id, [page({ added: [tx("p1", { pending: true })] })]));
    expect(spending.all()).toEqual([-4200]);

    applySync(
      db,
      batch(
        id,
        [
          page({
            modified: [tx("p1", { pending: true, amountCents: -4500 })],
            nextCursor: "c2",
          }),
        ],
        { startCursor: "c1" },
      ),
    );
    expect(spending.all()).toEqual([-4500]);

    applySync(
      db,
      batch(id, [page({ ...change, nextCursor: "c3" })], { startCursor: "c2" }),
    );
    expect(spending.all()).toEqual(expected);
  },
);

test("pending replaced by posted keeps the user's edits", () => {
  const { db } = setup();
  const id = connection(db);
  applySync(db, batch(id, [page({ added: [tx("p1", { pending: true })] })]));
  const pending = db
    .prepare("SELECT id FROM transactions WHERE pending=1")
    .pluck()
    .get() as string;
  db.prepare(
    "UPDATE transactions SET notes='keep', reviewed=1, spread_months=3, excluded=1 WHERE id=?",
  ).run(pending);
  const tag = randomUUIDv7();
  db.prepare("INSERT INTO tags(id,name) VALUES(?, 'meal')").run(tag);
  db.prepare(
    "INSERT INTO transaction_tags(transaction_id,tag_id) VALUES(?,?)",
  ).run(pending, tag);
  applySync(
    db,
    batch(
      id,
      [
        page({
          removed: [{ providerId: "p1", providerAccountId: "acc-card" }],
          nextCursor: "c2",
          hasMore: true,
        }),
        page({
          added: [tx("q1", { amountCents: -5000, pendingProviderId: "p1" })],
          nextCursor: "c3",
        }),
      ],
      { startCursor: "c1" },
    ),
  );
  const posted = db
    .prepare(
      "SELECT notes, reviewed, spread_months, excluded, pending_transaction_id FROM transactions WHERE pending=0 AND deleted_at IS NULL",
    )
    .get() as Record<string, unknown>;
  expect(posted).toMatchObject({
    notes: "keep",
    reviewed: 1,
    spread_months: 3,
    excluded: 1,
    pending_transaction_id: pending,
  });
  expect(
    db
      .prepare(
        "SELECT count(*) FROM transaction_tags WHERE deleted_at IS NULL AND tag_id=?",
      )
      .pluck()
      .get(tag),
  ).toBe(1);
});

test("a posted row links to its pending row before the pending row is removed", () => {
  const { db } = setup();
  const id = connection(db);
  applySync(db, batch(id, [page({ added: [tx("p1", { pending: true })] })]));
  const pending = db
    .prepare("SELECT id FROM transactions WHERE pending=1")
    .pluck()
    .get() as string;
  db.prepare(
    "UPDATE transactions SET notes='keep', reviewed=1, spread_months=3 WHERE id=?",
  ).run(pending);
  const tag = randomUUIDv7();
  db.prepare("INSERT INTO tags(id,name) VALUES(?, 'meal')").run(tag);
  db.prepare(
    "INSERT INTO transaction_tags(transaction_id,tag_id) VALUES(?,?)",
  ).run(pending, tag);
  applySync(
    db,
    batch(
      id,
      [
        page({
          added: [tx("q1", { amountCents: -5000, pendingProviderId: "p1" })],
          nextCursor: "c2",
        }),
      ],
      { startCursor: "c1" },
    ),
  );
  const posted = db
    .prepare(
      "SELECT id, notes, pending_transaction_id FROM transactions WHERE pending=0 AND deleted_at IS NULL",
    )
    .get() as { id: string; notes: string; pending_transaction_id: string };
  expect(posted.notes).toBe("keep");
  expect(posted.pending_transaction_id).toBe(pending);
  expect(
    db
      .prepare(
        "SELECT transaction_id FROM transaction_tags WHERE deleted_at IS NULL",
      )
      .pluck()
      .get(),
  ).toBe(posted.id);
  expect(
    db
      .prepare(
        "SELECT count(DISTINCT transaction_id) FROM v_ledger_lines WHERE transaction_id=? OR transaction_id=?",
      )
      .pluck()
      .get(pending, posted.id),
  ).toBe(1);
  applySync(
    db,
    batch(
      id,
      [
        page({
          removed: [{ providerId: "p1", providerAccountId: "acc-card" }],
          nextCursor: "c3",
        }),
      ],
      { startCursor: "c2" },
    ),
  );
  expect(
    db
      .prepare("SELECT notes FROM transactions WHERE id=?")
      .pluck()
      .get(posted.id),
  ).toBe("keep");

  // Sent again after its posted row arrived, by either list: still one meal.
  for (const [i, list] of (["added", "modified"] as const).entries()) {
    applySync(
      db,
      batch(
        id,
        [
          page({
            [list]: [tx("p1", { pending: true })],
            nextCursor: `again${i}`,
          }),
        ],
        { startCursor: i ? "again0" : "c3" },
      ),
    );
    expect(
      db
        .prepare("SELECT count(DISTINCT transaction_id) FROM v_ledger_lines")
        .pluck()
        .get(),
    ).toBe(1);
  }
});

test("removing a replaced pending row leaves a similar posted row alone", () => {
  const { db } = setup();
  const id = connection(db);
  applySync(db, batch(id, [page({ added: [tx("p1", { pending: true })] })]));
  db.prepare("UPDATE transactions SET notes='keep', excluded=1").run();
  applySync(
    db,
    batch(
      id,
      [
        page({
          added: [tx("q1", { pendingProviderId: "p1" })],
          nextCursor: "c2",
        }),
      ],
      { startCursor: "c1" },
    ),
  );
  applySync(
    db,
    batch(
      id,
      [
        page({
          removed: [{ providerId: "p1", providerAccountId: "acc-card" }],
          added: [tx("q2")],
          nextCursor: "c3",
        }),
      ],
      { startCursor: "c2" },
    ),
  );
  expect(
    db
      .prepare(
        `SELECT p.provider_id id, t.notes, t.excluded FROM transactions t
         JOIN transaction_provider_links l ON l.transaction_id=t.id
         JOIN provider_transactions p ON p.id=l.provider_transaction_id
         WHERE t.deleted_at IS NULL ORDER BY 1`,
      )
      .all(),
  ).toEqual([
    { id: "q1", notes: "keep", excluded: 1 },
    { id: "q2", notes: null, excluded: 0 },
  ]);
});

test("a pending row and its posted row in one batch count once", () => {
  for (const flip of [false, true]) {
    const { db } = setup();
    const rows = [
      tx("p1", { pending: true }),
      tx("q1", { pendingProviderId: "p1" }),
    ];
    applySync(
      db,
      batch(connection(db), [page({ added: flip ? rows.reverse() : rows })]),
    );
    expect(
      db.prepare("SELECT count(*) FROM v_ledger_lines").pluck().get(),
    ).toBe(1);
  }
});

test("a hand-linked pair moves from the pending row to the posted row", () => {
  const { db } = setup();
  const id = connection(db);
  applySync(
    db,
    batch(
      id,
      [
        page({
          added: [
            tx("p1", { pending: true, amountCents: -2000 }),
            tx("in1", {
              providerAccountId: "acc-save",
              amountCents: 2000,
              merchant: "Transfer",
              description: "Transfer",
            }),
          ],
        }),
      ],
      {
        accounts: [
          {
            providerAccountId: "acc-card",
            name: "Everyday card",
            mask: "3103",
            kind: "checking",
            currency: "USD",
            balanceCents: 0,
            availableCents: 0,
            creditLimitCents: null,
            asOf: TODAY,
          },
          {
            providerAccountId: "acc-save",
            name: "Savings",
            mask: "3102",
            kind: "savings",
            currency: "USD",
            balanceCents: 2000,
            availableCents: 2000,
            creditLimitCents: null,
            asOf: TODAY,
          },
        ],
      },
    ),
  );
  const pending = db
    .prepare("SELECT id FROM transactions WHERE pending=1")
    .pluck()
    .get() as string;
  const incoming = db
    .prepare("SELECT id FROM transactions WHERE amount_cents=2000")
    .pluck()
    .get() as string;
  db.prepare(
    "INSERT INTO transfer_pairs(out_id,in_id,derived) VALUES(?,?,0)",
  ).run(pending, incoming);
  applySync(
    db,
    batch(
      id,
      [
        page({
          added: [
            tx("q1", {
              amountCents: -2000,
              pendingProviderId: "p1",
            }),
          ],
          nextCursor: "c2",
        }),
      ],
      {
        startCursor: "c1",
        accounts: [
          {
            providerAccountId: "acc-card",
            name: "Everyday card",
            mask: "3103",
            kind: "checking",
            currency: "USD",
            balanceCents: 0,
            availableCents: 0,
            creditLimitCents: null,
            asOf: TODAY,
          },
          {
            providerAccountId: "acc-save",
            name: "Savings",
            mask: "3102",
            kind: "savings",
            currency: "USD",
            balanceCents: 2000,
            availableCents: 2000,
            creditLimitCents: null,
            asOf: TODAY,
          },
        ],
      },
    ),
  );
  const posted = db
    .prepare(
      "SELECT id FROM transactions WHERE pending=0 AND amount_cents=-2000 AND deleted_at IS NULL",
    )
    .pluck()
    .get();
  expect(
    db
      .prepare(
        "SELECT out_id, in_id FROM transfer_pairs WHERE deleted_at IS NULL AND derived=0",
      )
      .get(),
  ).toEqual({ out_id: posted, in_id: incoming });
});

test("an ambiguous pending ask survives a later retype until the user reviews", () => {
  const { db } = setup();
  const id = connection(db);
  applySync(db, batch(id, [page({ added: [tx("p1", { pending: true })] })]));
  applySync(
    db,
    batch(
      id,
      [
        page({
          removed: [{ providerId: "p1", providerAccountId: "acc-card" }],
          added: [
            tx("q1", { amountCents: -5000 }),
            tx("q2", { amountCents: -4500 }),
          ],
          nextCursor: "c2",
        }),
      ],
      { startCursor: "c1" },
    ),
  );
  const asked = () =>
    db
      .prepare(
        "SELECT count(*) FROM transactions WHERE pending=0 AND deleted_at IS NULL AND needs_review=1 AND reviewed=0",
      )
      .pluck()
      .get();
  expect(asked()).toBe(2);
  retype(db, { full: true });
  expect(asked()).toBe(2);
  const flagged = () =>
    db
      .prepare(
        "SELECT id FROM transactions WHERE deleted_at IS NULL AND (needs_review=1 OR pending_ask=1)",
      )
      .pluck()
      .all() as string[];
  for (const row of flagged()) patchTransaction(db, row, { reviewed: true });
  expect(flagged()).toEqual([]);
});

test("a changed split amount adds one flagged difference", () => {
  const { db } = setup();
  const id = connection(db);
  applySync(
    db,
    batch(id, [page({ added: [tx("s1", { amountCents: -10000 })] })]),
  );
  const txId = db
    .prepare("SELECT id FROM transactions")
    .pluck()
    .get() as string;
  db.prepare(
    "INSERT INTO transaction_splits(transaction_id,amount_cents) VALUES(?, -6000), (?, -4000)",
  ).run(txId, txId);
  patchTransaction(db, txId, { reviewed: true });
  expect(reviewCount(db)).toBe(0);
  applySync(
    db,
    batch(
      id,
      [
        page({
          modified: [tx("s1", { amountCents: -12000 })],
          nextCursor: "c2",
        }),
      ],
      { startCursor: "c1" },
    ),
  );
  const parts = db
    .prepare(
      "SELECT amount_cents, flagged, category_id FROM transaction_splits WHERE deleted_at IS NULL ORDER BY amount_cents",
    )
    .all() as {
    amount_cents: number;
    flagged: number;
    category_id: string | null;
  }[];
  expect(parts.reduce((n, p) => n + p.amount_cents, 0)).toBe(-12000);
  expect(parts.some((p) => p.flagged === 1 && p.category_id === null)).toBe(
    true,
  );
  // It was reviewed as it stood before; the difference asks again.
  const [waiting] = listReview(db, { limit: 5 }).items;
  expect(waiting?.id).toBe(txId);
  expect(waiting?.why).toEqual(["A split no longer matches the bank amount."]);
  patchTransaction(db, txId, { reviewed: true });
  expect(reviewCount(db)).toBe(0);
});

test("a missing balance stays unknown and a real snapshot beats an estimate", () => {
  const { db } = setup();
  const id = connection(db);
  applySync(
    db,
    batch(id, [page({ added: [tx("a", { amountCents: -100 })] })], {
      accounts: [
        {
          providerAccountId: "acc-card",
          name: "Everyday card",
          mask: "3103",
          kind: "checking",
          currency: "USD",
          balanceCents: 5000,
          availableCents: 5000,
          creditLimitCents: null,
          asOf: TODAY,
        },
      ],
    }),
  );
  applySync(
    db,
    batch(
      id,
      [
        page({
          added: [tx("b", { date: "2026-12-20", amountCents: -200 })],
          nextCursor: "c1b",
        }),
      ],
      {
        startCursor: "c1",
        accounts: [
          {
            providerAccountId: "acc-card",
            name: "Everyday card",
            mask: "3103",
            kind: "checking",
            currency: "USD",
            balanceCents: 5000,
            availableCents: 5000,
            creditLimitCents: null,
            asOf: TODAY,
          },
        ],
      },
    ),
  );
  const account = db.prepare("SELECT id FROM accounts").pluck().get() as string;
  expect(
    db
      .prepare(
        "SELECT estimated, balance_cents FROM balance_snapshots WHERE date=?",
      )
      .get(TODAY),
  ).toEqual({ estimated: 0, balance_cents: 5000 });
  const earlier = db
    .prepare(
      "SELECT estimated FROM balance_snapshots WHERE date<? ORDER BY date DESC LIMIT 1",
    )
    .pluck()
    .get(TODAY);
  expect(earlier).toBe(1);
  expect(
    db
      .prepare(
        "SELECT balance_cents FROM balance_snapshots WHERE date='2026-12-21'",
      )
      .pluck()
      .get(),
  ).toBe(5100);
  expect(
    db
      .prepare(
        "SELECT balance_cents FROM balance_snapshots WHERE date='2026-12-20'",
      )
      .pluck()
      .get(),
  ).toBe(5100);
  applySync(
    db,
    batch(id, [page({ nextCursor: "c2" })], {
      startCursor: "c1b",
      accounts: [
        {
          providerAccountId: "acc-card",
          name: "Everyday card",
          mask: "3103",
          kind: "checking",
          currency: "USD",
          balanceCents: null,
          availableCents: null,
          creditLimitCents: null,
          asOf: TODAY,
        },
      ],
    }),
  );
  expect(
    db
      .prepare(
        "SELECT balance_cents FROM balance_snapshots WHERE account_id=? AND date=?",
      )
      .pluck()
      .get(account, TODAY),
  ).toBeNull();
});

test("a later estimate does not replace a real snapshot", () => {
  const { db } = setup();
  const id = connection(db);
  const checking = {
    providerAccountId: "acc-card",
    name: "Everyday card",
    mask: "3103",
    kind: "checking",
    currency: "USD",
    balanceCents: 5000,
    availableCents: 5000,
    creditLimitCents: null,
    asOf: TODAY,
  };
  applySync(
    db,
    batch(
      id,
      [page({ added: [tx("a", { amountCents: -100, date: "2026-12-20" })] })],
      {
        accounts: [checking],
      },
    ),
  );
  applySync(
    db,
    batch(id, [page({ nextCursor: "c2" })], {
      startCursor: "c1",
      today: "2026-12-23",
      accounts: [{ ...checking, balanceCents: 4900, asOf: "2026-12-23" }],
    }),
  );
  expect(
    db
      .prepare(
        "SELECT estimated, balance_cents FROM balance_snapshots WHERE date=?",
      )
      .get(TODAY),
  ).toEqual({ estimated: 0, balance_cents: 5000 });
  // A late charge explains today, not a balance the bank already gave: days
  // before that balance are walked back from it.
  applySync(
    db,
    batch(
      id,
      [
        page({
          added: [tx("late", { amountCents: -700, date: "2026-12-21" })],
          nextCursor: "c3",
        }),
      ],
      {
        startCursor: "c2",
        today: "2026-12-23",
        accounts: [{ ...checking, balanceCents: 4900, asOf: "2026-12-23" }],
      },
    ),
  );
  const on = (day: string) =>
    db
      .prepare("SELECT balance_cents FROM balance_snapshots WHERE date=?")
      .pluck()
      .get(day);
  expect([on("2026-12-22"), on("2026-12-21"), on("2026-12-20")]).toEqual([
    5000, 5000, 5700,
  ]);
});

test("a holdings fetch replaces the day's picture", () => {
  const { db } = setup();
  const id = connection(db);
  const accounts = [
    {
      providerAccountId: "acc-broker",
      name: "Brokerage",
      mask: "3106",
      kind: "investment",
      currency: "USD",
      balanceCents: 1000,
      availableCents: null,
      creditLimitCents: null,
      asOf: TODAY,
    },
  ];
  applySync(
    db,
    batch(id, [page({ nextCursor: "c1" })], {
      accounts,
      securities: [
        {
          providerSecurityId: "sec-a",
          name: "Fund A",
          ticker: "AAA",
          currency: "USD",
          cashEquivalent: false,
        },
        {
          providerSecurityId: "sec-b",
          name: "Fund B",
          ticker: "BBB",
          currency: "USD",
          cashEquivalent: false,
        },
      ],
      holdings: [
        {
          providerAccountId: "acc-broker",
          providerSecurityId: "sec-a",
          quantity: "1",
          priceCents: 100,
          valueCents: 100,
          costBasisCents: 90,
        },
        {
          providerAccountId: "acc-broker",
          providerSecurityId: "sec-b",
          quantity: "2",
          priceCents: 50,
          valueCents: null,
          costBasisCents: null,
        },
      ],
    }),
  );
  expect(
    db
      .prepare(
        "SELECT count(*) FROM holding_snapshots WHERE deleted_at IS NULL",
      )
      .pluck()
      .get(),
  ).toBe(2);
  applySync(
    db,
    batch(id, [page({ nextCursor: "c2" })], {
      startCursor: "c1",
      accounts,
      securities: [
        {
          providerSecurityId: "sec-a",
          name: "Fund A",
          ticker: "AAA",
          currency: "USD",
          cashEquivalent: false,
        },
      ],
      holdings: [
        {
          providerAccountId: "acc-broker",
          providerSecurityId: "sec-a",
          quantity: "1",
          priceCents: 110,
          valueCents: 110,
          costBasisCents: 90,
        },
      ],
    }),
  );
  expect(
    db
      .prepare(
        "SELECT count(*) FROM holding_snapshots WHERE deleted_at IS NULL",
      )
      .pluck()
      .get(),
  ).toBe(1);
  expect(
    db
      .prepare(
        "SELECT value_cents FROM holding_snapshots WHERE deleted_at IS NULL",
      )
      .pluck()
      .get(),
  ).toBe(110);
});

test("a disappeared account keeps its history", () => {
  const { db } = setup();
  const id = connection(db);
  applySync(db, batch(id, [page({ added: [tx("a")] })]));
  applySync(
    db,
    batch(id, [page({ nextCursor: "c2" })], {
      startCursor: "c1",
      accounts: [],
    }),
  );
  expect(db.prepare("SELECT closed_date FROM accounts").pluck().get()).toBe(
    TODAY,
  );
  expect(
    db
      .prepare("SELECT count(*) FROM transactions WHERE deleted_at IS NULL")
      .pluck()
      .get(),
  ).toBe(1);
});

test("killing during the write leaves the old state", async () => {
  const store = setup();
  const id = connection(store.db);
  applySync(store.db, batch(id, [page({ added: [tx("a")] })]));
  const before = store.db
    .prepare("SELECT count(*) FROM transactions")
    .pluck()
    .get();
  const marker = join(store.db.name, "..", "step");
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
      import { open } from ${JSON.stringify(new URL("../src/database.ts", import.meta.url).pathname)};
      import { applySync } from ${JSON.stringify(new URL("../src/sync.ts", import.meta.url).pathname)};
      import { writeFileSync } from "node:fs";
      const db = open(${JSON.stringify(store.db.name)});
      applySync(db, ${JSON.stringify(
        batch(id, [page({ added: [tx("b")], nextCursor: "c2" })], {
          startCursor: "c1",
        }),
      )}, (step) => {
        if (step === "transactions") {
          writeFileSync(${JSON.stringify(marker)}, "1");
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000);
        }
      });
      `,
    ],
    { stdio: "ignore" },
  );
  const started = Date.now();
  while (Date.now() - started < 5000) {
    try {
      const { readFileSync } = await import("node:fs");
      readFileSync(marker);
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 20));
    }
  }
  child.kill("SIGKILL");
  await new Promise((r) => child.once("exit", r));
  expect(
    store.db.prepare("SELECT count(*) FROM transactions").pluck().get(),
  ).toBe(before);
  expect(readCursor(store.db, id).cursor).toBe("c1");
});

test("a recurring match moves with the posted replacement", () => {
  const { db } = setup();
  const id = connection(db);
  applySync(db, batch(id, [page({ added: [tx("p1", { pending: true })] })]));
  const pending = db
    .prepare("SELECT id FROM transactions WHERE pending=1")
    .pluck()
    .get() as string;
  db.prepare("INSERT INTO recurrings(name) VALUES('Bistro')").run();
  db.prepare(
    "INSERT INTO recurring_occurrences(recurring_id,due_date,amount_cents,status,matched_transaction_id) SELECT id, ?, -4200, 'matched', ? FROM recurrings",
  ).run(TODAY, pending);
  applySync(
    db,
    batch(
      id,
      [
        page({
          removed: [{ providerId: "p1", providerAccountId: "acc-card" }],
          added: [tx("q1", { amountCents: -5000, pendingProviderId: "p1" })],
          nextCursor: "c2",
        }),
      ],
      { startCursor: "c1" },
    ),
  );
  const posted = db
    .prepare(
      "SELECT id FROM transactions WHERE pending=0 AND deleted_at IS NULL",
    )
    .pluck()
    .get();
  expect(
    db
      .prepare(
        "SELECT matched_transaction_id FROM recurring_occurrences WHERE deleted_at IS NULL",
      )
      .pluck()
      .get(),
  ).toBe(posted);
  expect(search(db, "bistro").ids).toContain(posted);
});

test("a posted row under the user's name keeps the bank's name for it", () => {
  const { db } = setup();
  const id = connection(db);
  applySync(db, batch(id, [page({ added: [tx("p1", { pending: true })] })]));
  const pending = db.prepare("SELECT id FROM transactions").pluck().get();
  patchTransaction(db, pending as string, { merchant: "My Bistro" });
  applySync(
    db,
    batch(
      id,
      [
        page({
          removed: [{ providerId: "p1", providerAccountId: "acc-card" }],
          added: [
            tx("q1", { merchant: "BISTRO POSTED", pendingProviderId: "p1" }),
          ],
          nextCursor: "c2",
        }),
      ],
      { startCursor: "c1" },
    ),
  );
  const posted = db
    .prepare("SELECT id FROM transactions WHERE deleted_at IS NULL")
    .pluck()
    .get() as string;
  patchTransaction(db, posted, { merchant: null });
  expect(
    db
      .prepare("SELECT merchant FROM transactions WHERE id=?")
      .pluck()
      .get(posted),
  ).toBe("BISTRO POSTED");
});

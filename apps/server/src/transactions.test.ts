import { expect, test } from "vitest";
import { filterText, parseFilter } from "@budget-buddy/db/filters";
import {
  listTransactions,
  transactionTotals,
} from "@budget-buddy/db/transactions";
import { retype } from "@budget-buddy/db/typing";
import { headers, withApp } from "./test-app.ts";

const write = {
  ...headers({ origin: "http://localhost" }),
  "content-type": "application/json",
};

function seedLedger(db: import("@budget-buddy/db/database").Db) {
  const checking = db
    .prepare(
      "INSERT INTO accounts(kind,name,currency) VALUES('checking','Household','USD') RETURNING id",
    )
    .pluck()
    .get() as string;
  const euro = db
    .prepare(
      "INSERT INTO accounts(kind,name,currency) VALUES('checking','Travel','EUR') RETURNING id",
    )
    .pluck()
    .get() as string;
  const group = db
    .prepare(
      "INSERT INTO category_groups(name) VALUES('Fixture food') RETURNING id",
    )
    .pluck()
    .get() as string;
  const groceries = db
    .prepare(
      "INSERT INTO categories(name,group_id) VALUES('Groceries',?) RETURNING id",
    )
    .pluck()
    .get(group) as string;
  const dining = db
    .prepare(
      "INSERT INTO categories(name,group_id) VALUES('Dining',?) RETURNING id",
    )
    .pluck()
    .get(group) as string;
  const insert = db.prepare(
    `INSERT INTO transactions(account_id,date,amount_cents,merchant,description,category_id,category_source)
 VALUES(?,?,?,?,?,?,?) RETURNING id`,
  );
  const market = insert
    .pluck()
    .get(
      checking,
      "2026-03-10",
      -10000,
      "Market",
      "MARKET 12",
      groceries,
      "provider",
    ) as string;
  const cafe = insert
    .pluck()
    .get(
      checking,
      "2026-03-09",
      -2500,
      "Cafe",
      "CAFE",
      dining,
      "provider",
    ) as string;
  const mystery = insert
    .pluck()
    .get(
      checking,
      "2026-03-08",
      -1800,
      "Corner",
      "CORNER",
      null,
      "none",
    ) as string;
  const pay = insert
    .pluck()
    .get(
      checking,
      "2026-03-07",
      500000,
      "Employer",
      "PAY",
      null,
      "none",
    ) as string;
  const abroad = insert
    .pluck()
    .get(
      euro,
      "2026-03-06",
      -4000,
      "Hotel",
      "HOTEL",
      dining,
      "provider",
    ) as string;
  const zelle = insert
    .pluck()
    .get(
      checking,
      "2026-03-05",
      -150000,
      "Roommate",
      "ZELLE",
      null,
      "none",
    ) as string;
  db.prepare(
    "UPDATE transactions SET plaid_primary='TRANSFER_OUT' WHERE id=?",
  ).run(zelle);
  retype(db);
  return {
    checking,
    groceries,
    dining,
    market,
    cafe,
    mystery,
    pay,
    zelle,
    abroad,
  };
}

test("lists with a cursor, filters with NOT, and totals from ledger lines", async () => {
  const ctx = withApp({ seed: seedLedger });
  try {
    const first = await ctx.app.request("/api/v1/transactions?limit=2", {
      headers: headers(),
    });
    expect(first.status).toBe(200);
    const page = await first.json();
    expect(page.items).toHaveLength(2);
    expect(page.items[0].date >= page.items[1].date).toBe(true);
    expect(page.nextCursor).toEqual(expect.any(String));
    const second = await ctx.app.request(
      "/api/v1/transactions?limit=2&cursor=" + page.nextCursor,
      { headers: headers() },
    );
    const rest = await second.json();
    expect(rest.items[0].id).not.toBe(page.items[0].id);

    const groceries = ctx.db
      .prepare(
        "SELECT c.id FROM categories c JOIN category_groups g ON g.id=c.group_id WHERE c.name='Groceries' AND g.name='Fixture food'",
      )
      .pluck()
      .get() as string;
    const notCat = await ctx.app.request(
      "/api/v1/transactions?filters=" +
        encodeURIComponent("not.categories=" + groceries),
      { headers: headers() },
    );
    const notBody = await notCat.json();
    expect(
      notBody.items.map((row: { merchant: string }) => row.merchant),
    ).toEqual(
      expect.arrayContaining([
        "Cafe",
        "Corner",
        "Employer",
        "Hotel",
        "Roommate",
      ]),
    );
    expect(
      notBody.items.some(
        (row: { merchant: string }) => row.merchant === "Market",
      ),
    ).toBe(false);
    expect(
      notBody.items.some(
        (row: { merchant: string }) => row.merchant === "Corner",
      ),
    ).toBe(true);

    const totals = await ctx.app.request("/api/v1/transactions/totals", {
      headers: headers(),
    });
    const sum = await totals.json();
    expect(sum.foreignCount).toBe(1);
    expect(sum.moneyOutCents).toBe(10000 + 2500 + 1800 + 150000);
    expect(sum.moneyInCents).toBe(500000);
    // Unexplained inflow is regular until reviewed, so it lowers net spend.
    expect(sum.netSpendCents).toBe(10000 + 2500 + 1800 - 500000);

    const badDate = await ctx.app.request(
      "/api/v1/transactions?from=2026-02-29",
      { headers: headers() },
    );
    expect(badDate.status).toBe(400);
  } finally {
    ctx.close();
  }
});

test("split totals count children once, not the parent as well", async () => {
  const ctx = withApp({
    seed(db) {
      const ids = seedLedger(db);
      db.prepare(
        "INSERT INTO transaction_splits(transaction_id,category_id,amount_cents) VALUES(?,?,?)",
      ).run(ids.market, ids.groceries, -6000);
      db.prepare(
        "INSERT INTO transaction_splits(transaction_id,category_id,amount_cents) VALUES(?,?,?)",
      ).run(ids.market, ids.dining, -4000);
      retype(db);
    },
  });
  try {
    const totals = await ctx.app.request("/api/v1/transactions/totals", {
      headers: headers(),
    });
    const sum = await totals.json();
    expect(sum.moneyOutCents).toBe(10000 + 2500 + 1800 + 150000);
    const groceries = ctx.db
      .prepare(
        "SELECT c.id FROM categories c JOIN category_groups g ON g.id=c.group_id WHERE c.name='Groceries' AND g.name='Fixture food'",
      )
      .pluck()
      .get() as string;
    const filtered = await ctx.app.request(
      "/api/v1/transactions/totals?categories=" + groceries,
      { headers: headers() },
    );
    expect((await filtered.json()).moneyOutCents).toBe(6000);
  } finally {
    ctx.close();
  }
});

test("spread totals use ledger lines and never double the parent", async () => {
  const ctx = withApp({
    seed(db) {
      const ids = seedLedger(db);
      db.prepare("UPDATE transactions SET spread_months=3 WHERE id=?").run(
        ids.market,
      );
      retype(db);
    },
  });
  try {
    const cash = await ctx.app.request(
      "/api/v1/transactions/totals?from=2026-03-01&to=2026-03-31",
      { headers: headers() },
    );
    expect((await cash.json()).moneyOutCents).toBe(
      10000 + 2500 + 1800 + 150000,
    );
    const april = await ctx.app.request(
      "/api/v1/transactions/totals?date=budget&from=2026-04-01&to=2026-04-30",
      { headers: headers() },
    );
    const part = await april.json();
    expect(part.moneyOutCents).toBe(3333);
    expect(part.count).toBe(1);
  } finally {
    ctx.close();
  }
});

test("search treats quotes, percents and operators as text", async () => {
  const ctx = withApp({ seed: seedLedger });
  try {
    for (const q of ['" OR 1=1 --', "%", "NEAR(", "Market"]) {
      const response = await ctx.app.request(
        "/api/v1/transactions?search=" + encodeURIComponent(q),
        { headers: headers() },
      );
      expect(response.status).toBe(200);
    }
    const hit = await ctx.app.request("/api/v1/transactions?search=Market", {
      headers: headers(),
    });
    expect((await hit.json()).items).toHaveLength(1);
    const none = await ctx.app.request(
      "/api/v1/transactions?search=" + encodeURIComponent('" OR 1=1 --'),
      { headers: headers() },
    );
    expect((await none.json()).items).toHaveLength(0);
  } finally {
    ctx.close();
  }
});

test("user category wins, clearing restores the bank, bank fields stay put", async () => {
  const ctx = withApp({ seed: seedLedger });
  try {
    const market = ctx.db
      .prepare("SELECT id FROM transactions WHERE merchant='Market'")
      .pluck()
      .get() as string;
    const dining = ctx.db
      .prepare("SELECT id FROM categories WHERE name='Dining'")
      .pluck()
      .get() as string;
    const groceries = ctx.db
      .prepare(
        "SELECT c.id FROM categories c JOIN category_groups g ON g.id=c.group_id WHERE c.name='Groceries' AND g.name='Fixture food'",
      )
      .pluck()
      .get() as string;
    ctx.db
      .prepare(
        "INSERT INTO category_provider_keys(provider_key,category_id) VALUES('FOOD_GROCERIES',?)",
      )
      .run(groceries);
    ctx.db
      .prepare(
        "UPDATE transactions SET plaid_detailed='FOOD_GROCERIES' WHERE id=?",
      )
      .run(market);

    const patched = await ctx.app.request("/api/v1/transactions/" + market, {
      method: "PATCH",
      headers: write,
      body: JSON.stringify({ categoryId: dining, notes: "weekly shop" }),
    });
    expect(patched.status).toBe(200);
    const { batch } = await patched.json();
    const after = await (
      await ctx.app.request("/api/v1/transactions/" + market, {
        headers: headers(),
      })
    ).json();
    expect(after.categoryId).toBe(dining);
    expect(after.categorySource).toBe("user");
    expect(after.notes).toBe("weekly shop");
    expect(after.description).toBe("MARKET 12");
    expect(after.amountCents).toBe(-10000);
    expect(after.history.length).toBeGreaterThan(0);

    const bank = await ctx.app.request("/api/v1/transactions/" + market, {
      method: "PATCH",
      headers: write,
      body: JSON.stringify({ amountCents: -1, date: "2026-01-01" }),
    });
    expect(bank.status).toBe(400);

    const cleared = await ctx.app.request("/api/v1/transactions/" + market, {
      method: "PATCH",
      headers: write,
      body: JSON.stringify({ categoryId: null }),
    });
    expect(cleared.status).toBe(200);
    const restored = await (
      await ctx.app.request("/api/v1/transactions/" + market, {
        headers: headers(),
      })
    ).json();
    expect(restored.categoryId).toBe(groceries);
    expect(restored.categorySource).toBe("provider");

    await ctx.app.request("/api/v1/transactions/" + market, {
      method: "PATCH",
      headers: write,
      body: JSON.stringify({ notes: "later" }),
    });
    const undone = await ctx.app.request("/api/v1/undo", {
      method: "POST",
      headers: write,
      body: JSON.stringify({ batchId: batch }),
    });
    const undoBody = await undone.json();
    expect(
      undoBody.skipped.some((row: { field: string }) => row.field === "notes"),
    ).toBe(true);
  } finally {
    ctx.close();
  }
});

test("splits must sum, spreading accepts 1 3 6 12, bulk refuses a changed count", async () => {
  const ctx = withApp({ seed: seedLedger });
  try {
    const market = ctx.db
      .prepare("SELECT id FROM transactions WHERE merchant='Market'")
      .pluck()
      .get() as string;
    const groceries = ctx.db
      .prepare(
        "SELECT c.id FROM categories c JOIN category_groups g ON g.id=c.group_id WHERE c.name='Groceries' AND g.name='Fixture food'",
      )
      .pluck()
      .get() as string;
    const dining = ctx.db
      .prepare("SELECT id FROM categories WHERE name='Dining'")
      .pluck()
      .get() as string;
    const bad = await ctx.app.request(
      "/api/v1/transactions/" + market + "/splits",
      {
        method: "PUT",
        headers: write,
        body: JSON.stringify({
          parts: [
            { categoryId: groceries, amountCents: -6000 },
            { categoryId: dining, amountCents: -3000 },
          ],
        }),
      },
    );
    expect(bad.status).toBe(400);
    const good = await ctx.app.request(
      "/api/v1/transactions/" + market + "/splits",
      {
        method: "PUT",
        headers: write,
        body: JSON.stringify({
          parts: [
            { categoryId: groceries, amountCents: -6000 },
            { categoryId: dining, amountCents: -4000 },
          ],
        }),
      },
    );
    expect(good.status).toBe(200);
    const spread = await ctx.app.request("/api/v1/transactions/" + market, {
      method: "PATCH",
      headers: write,
      body: JSON.stringify({ spreadMonths: 3 }),
    });
    expect(spread.status).toBe(200);
    const badSpread = await ctx.app.request("/api/v1/transactions/" + market, {
      method: "PATCH",
      headers: write,
      body: JSON.stringify({ spreadMonths: 2 }),
    });
    expect(badSpread.status).toBe(400);

    const preview = await ctx.app.request("/api/v1/transactions/bulk-preview", {
      method: "POST",
      headers: write,
      body: JSON.stringify({ filters: "search=Cafe" }),
    });
    expect((await preview.json()).count).toBe(1);
    const stale = await ctx.app.request("/api/v1/transactions/bulk", {
      method: "POST",
      headers: write,
      body: JSON.stringify({
        filters: "search=Cafe",
        count: 99,
        reviewed: true,
      }),
    });
    expect(stale.status).toBe(409);
    const ok = await ctx.app.request("/api/v1/transactions/bulk", {
      method: "POST",
      headers: write,
      body: JSON.stringify({
        filters: "search=Cafe",
        count: 1,
        reviewed: true,
      }),
    });
    expect(ok.status).toBe(200);
  } finally {
    ctx.close();
  }
});

test("review queue explains rows, offers likely categories, remembers an answer", async () => {
  const ctx = withApp({ seed: seedLedger });
  try {
    const queue = await ctx.app.request("/api/v1/review", {
      headers: headers(),
    });
    const body = await queue.json();
    const zelle = body.items.find(
      (row: { merchant: string }) => row.merchant === "Roommate",
    );
    expect(zelle.question).toBe("own-account-or-spending");
    expect(zelle.why[0]).toMatch(/own account/);
    expect(Array.isArray(zelle.likelyCategories)).toBe(true);
    const pay = body.items.find(
      (row: { merchant: string }) => row.merchant === "Employer",
    );
    expect(pay.why.join(" ")).toMatch(/money in/);

    const answered = await ctx.app.request(
      "/api/v1/review/" + zelle.id + "/answer",
      {
        method: "POST",
        headers: write,
        body: JSON.stringify({ choice: "spending", remember: true }),
      },
    );
    expect(answered.status).toBe(200);
    const result = await answered.json();
    expect(result.ruleId).toEqual(expect.any(String));
    const rule = ctx.db
      .prepare("SELECT conditions, actions FROM rules WHERE id=?")
      .get(result.ruleId) as { conditions: string; actions: string };
    expect(rule.conditions).toMatch(/Roommate/);
    expect(rule.actions).toMatch(/regular/);
    const after = await (
      await ctx.app.request("/api/v1/review", { headers: headers() })
    ).json();
    expect(after.items.some((row: { id: string }) => row.id === zelle.id)).toBe(
      false,
    );
  } finally {
    ctx.close();
  }
});

test("detail includes the pair partner, and a missing id is 404", async () => {
  const ctx = withApp({
    seed(db) {
      const ids = seedLedger(db);
      const card = db
        .prepare(
          "INSERT INTO accounts(kind,name,currency) VALUES('credit','Card','USD') RETURNING id",
        )
        .pluck()
        .get() as string;
      const inflow = db
        .prepare(
          `INSERT INTO transactions(account_id,date,amount_cents,merchant,description)
 VALUES(?, '2026-03-04', 80000, 'Card payment', 'PAYMENT') RETURNING id`,
        )
        .pluck()
        .get(card) as string;
      const outflow = db
        .prepare(
          `INSERT INTO transactions(account_id,date,amount_cents,merchant,description)
 VALUES(?, '2026-03-04', -80000, 'Card payment', 'PAYMENT') RETURNING id`,
        )
        .pluck()
        .get(ids.checking) as string;
      db.prepare(
        "INSERT INTO transfer_pairs(out_id,in_id,derived) VALUES(?,?,0)",
      ).run(outflow, inflow);
      retype(db);
    },
  });
  try {
    const missing = await ctx.app.request(
      "/api/v1/transactions/00000000-0000-7000-8000-000000000099",
      { headers: headers() },
    );
    expect(missing.status).toBe(404);
    const outflow = ctx.db
      .prepare(
        "SELECT id FROM transactions WHERE amount_cents=-80000 AND merchant='Card payment'",
      )
      .pluck()
      .get() as string;
    const inflow = ctx.db
      .prepare(
        "SELECT id FROM transactions WHERE amount_cents=80000 AND merchant='Card payment'",
      )
      .pluck()
      .get() as string;
    const detail = await (
      await ctx.app.request("/api/v1/transactions/" + outflow, {
        headers: headers(),
      })
    ).json();
    expect(detail.pair.partnerId).toBe(inflow);
    expect(detail.description).toBe("PAYMENT");
  } finally {
    ctx.close();
  }
});

test("tags can be created, listed and attached", async () => {
  const ctx = withApp({ seed: seedLedger });
  try {
    const created = await ctx.app.request("/api/v1/tags", {
      method: "POST",
      headers: write,
      body: JSON.stringify({ name: "shared" }),
    });
    expect(created.status).toBe(200);
    const tag = await created.json();
    const empty = await ctx.app.request("/api/v1/tags", {
      method: "POST",
      headers: write,
      body: JSON.stringify({ name: "  " }),
    });
    expect(empty.status).toBe(400);
    const market = ctx.db
      .prepare("SELECT id FROM transactions WHERE merchant='Market'")
      .pluck()
      .get() as string;
    const patched = await ctx.app.request("/api/v1/transactions/" + market, {
      method: "PATCH",
      headers: write,
      body: JSON.stringify({ tags: [tag.id] }),
    });
    expect(patched.status).toBe(200);
    const listed = await (
      await ctx.app.request("/api/v1/transactions?tags=" + tag.id, {
        headers: headers(),
      })
    ).json();
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0].tags[0].name).toBe("shared");
  } finally {
    ctx.close();
  }
});

test("every filter and its NOT survive the canonical query text over HTTP", async () => {
  const ctx = withApp({ seed: seedLedger });
  try {
    const groceries = ctx.db
      .prepare(
        "SELECT c.id FROM categories c JOIN category_groups g ON g.id=c.group_id WHERE c.name='Groceries' AND g.name='Fixture food'",
      )
      .pluck()
      .get() as string;
    const checking = ctx.db
      .prepare("SELECT id FROM accounts WHERE name='Household'")
      .pluck()
      .get() as string;
    const group = ctx.db
      .prepare("SELECT id FROM category_groups WHERE name='Fixture food'")
      .pluck()
      .get() as string;
    const cases = [
      { search: "Market" },
      { "not.search": "Market" },
      { from: "2026-03-08", to: "2026-03-10" },
      { "not.dates": "2026-03-08,2026-03-10" },
      { accounts: checking },
      { "not.accounts": checking },
      { categories: groceries },
      { "not.categories": groceries },
      { groups: group },
      { "not.groups": group },
      { minAmount: -3000, maxAmount: -1000 },
      { "not.amount": "-3000,-1000" },
      { types: "regular" },
      { "not.types": "transfer" },
      { pending: "0" },
      { "not.pending": "1" },
      { excluded: "0" },
      { "not.excluded": "1" },
      { needsReview: "1" },
      { "not.needsReview": "1" },
      { unanswered: "1" },
      { "not.unanswered": "1" },
      { uncategorized: "1" },
      { "not.uncategorized": "1" },
    ];
    for (const raw of cases) {
      const filter = parseFilter(raw);
      const text = filterText(filter);
      const listed = await ctx.app.request("/api/v1/transactions?" + text, {
        headers: headers(),
      });
      expect(listed.status).toBe(200);
      const body = await listed.json();
      const direct = listTransactions(ctx.db, filter, { limit: 50 });
      expect(body.items.map((row: { id: string }) => row.id)).toEqual(
        direct.items.map((row) => row.id),
      );
      const totals = await ctx.app.request(
        "/api/v1/transactions/totals?" + text,
        { headers: headers() },
      );
      expect(totals.status).toBe(200);
      const sum = await totals.json();
      const want = transactionTotals(ctx.db, filter);
      expect(sum.count).toBe(want.count);
      expect(sum.moneyOutCents).toBe(want.moneyOutCents);
      expect(sum.filters).toBe(text);
    }
    const unknown = await ctx.app.request(
      "/api/v1/transactions?notCategories=" + groceries,
      { headers: headers() },
    );
    expect(unknown.status).toBe(400);
    const dropped = await ctx.app.request(
      "/api/v1/transactions/totals?not.categories=" + groceries,
      { headers: headers() },
    );
    expect(dropped.status).toBe(200);
    expect((await dropped.json()).count).toBeLessThan(6);
  } finally {
    ctx.close();
  }
});

test("GET transaction routes do not change the database", async () => {
  const ctx = withApp({ seed: seedLedger });
  try {
    const before = ctx.db.prepare("SELECT total_changes()").pluck().get();
    for (const path of [
      "/api/v1/transactions",
      "/api/v1/transactions/totals",
      "/api/v1/tags",
      "/api/v1/review",
    ])
      expect((await ctx.app.request(path, { headers: headers() })).status).toBe(
        200,
      );
    expect(ctx.db.prepare("SELECT total_changes()").pluck().get()).toBe(before);
  } finally {
    ctx.close();
  }
});

test("needing review ends once a row is reviewed, and a row says it is split or a refund", async () => {
  const ctx = withApp();
  try {
    const ids = seedLedger(ctx.db);
    const list = async (query: string) =>
      (
        await (
          await ctx.app.request("/api/v1/transactions?" + query, {
            headers: headers(),
          })
        ).json()
      ).items as {
        id: string;
        typeReason: string | null;
        splits: { amountCents: number }[];
        recurring: boolean;
      }[];
    // Money in that is not income waits for a look, and still does by its own
    // stored flag after it has had one.
    ctx.db
      .prepare("UPDATE transactions SET reviewed=1 WHERE id=?")
      .run(ids.zelle);
    expect((await list("needsReview=1")).map((r) => r.id)).not.toContain(
      ids.zelle,
    );
    expect((await list("not.needsReview=1")).map((r) => r.id)).toContain(
      ids.zelle,
    );
    const totals = await (
      await ctx.app.request("/api/v1/transactions/totals?needsReview=1", {
        headers: headers(),
      })
    ).json();
    expect(totals.count).toBe((await list("needsReview=1")).length);

    await ctx.app.request(`/api/v1/transactions/${ids.market}/splits`, {
      method: "PUT",
      headers: write,
      body: JSON.stringify({
        parts: [
          { categoryId: null, amountCents: -6000 },
          { categoryId: null, amountCents: -4000 },
        ],
      }),
    });
    const rows = await list("");
    const market = rows.find((r) => r.id === ids.market)!;
    expect(market.splits.map((part) => part.amountCents)).toEqual([
      -6000, -4000,
    ]);
    expect(market.recurring).toBe(false);
    expect(rows.find((r) => r.id === ids.zelle)!.typeReason).toBe(
      "unpaired-transfer",
    );
  } finally {
    ctx.close();
  }
});

test("detail says when each change was made, what it shared, when it was bought and what was refunded", async () => {
  let ids!: ReturnType<typeof seedLedger>;
  const ctx = withApp({
    seed(db) {
      ids = seedLedger(db);
    },
  });
  try {
    const [first, second] = ctx.db
      .prepare(
        "SELECT id FROM transactions WHERE account_id=? ORDER BY date LIMIT 2",
      )
      .pluck()
      .all(ids.checking) as string[];
    const bulk = await ctx.app.request("/api/v1/transactions/bulk", {
      method: "POST",
      headers: write,
      body: JSON.stringify({ ids: [first, second], count: 2, reviewed: true }),
    });
    expect(bulk.status).toBe(200);
    await ctx.app.request(`/api/v1/transactions/${first}`, {
      method: "PATCH",
      headers: write,
      body: JSON.stringify({ notes: "Mine alone" }),
    });
    const connection = ctx.db
      .prepare(
        "INSERT INTO connections(environment) VALUES('mock') RETURNING id",
      )
      .pluck()
      .get();
    const raw = ctx.db
      .prepare(
        "INSERT INTO provider_transactions(connection_id,provider_id,payload) VALUES(?,'row',?) RETURNING id",
      )
      .pluck()
      .get(
        connection,
        JSON.stringify({
          authorized_date: "2026-03-01",
          website: "example.com",
          location: { address: null, city: "Springfield", region: "IL" },
          counterparties: [{ name: "Sample Payments" }, { name: null }],
          payment_meta: { payer: "sample payments" },
        }),
      );
    ctx.db
      .prepare(
        "INSERT INTO transaction_provider_links(transaction_id,provider_transaction_id) VALUES(?,?)",
      )
      .run(first, raw);
    ctx.db
      .prepare("UPDATE transactions SET refund_of=? WHERE id=?")
      .run(first, second);
    const detail = await (
      await ctx.app.request(`/api/v1/transactions/${first}`, {
        headers: headers(),
      })
    ).json();
    expect(detail.authorizedDate).toBe("2026-03-01");
    expect(detail.bankDetails).toEqual({
      place: "Springfield, IL",
      store: null,
      website: "example.com",
      parties: ["Sample Payments"],
    });
    expect(detail.refunds).toEqual([{ id: second }]);
    expect(
      detail.history.map((h: { field: string; shared: boolean }) => [
        h.field,
        h.shared,
      ]),
    ).toEqual([
      ["reviewed", true],
      ["notes", false],
    ]);
    expect(new Date(detail.history[0].at).getTime()).toBeGreaterThan(0);
  } finally {
    ctx.close();
  }
});

test("bulk tag edits mark history shared, and a carried-over pending tag can be undone", async () => {
  let ids!: ReturnType<typeof seedLedger>;
  const ctx = withApp({
    seed(db) {
      ids = seedLedger(db);
    },
  });
  try {
    const [first, second] = ctx.db
      .prepare(
        "SELECT id FROM transactions WHERE account_id=? ORDER BY date LIMIT 2",
      )
      .pluck()
      .all(ids.checking) as string[];
    const made = await (
      await ctx.app.request("/api/v1/tags", {
        method: "POST",
        headers: write,
        body: JSON.stringify({ name: "Trip" }),
      })
    ).json();
    const bulk = await ctx.app.request("/api/v1/transactions/bulk", {
      method: "POST",
      headers: write,
      body: JSON.stringify({
        ids: [first, second],
        count: 2,
        tags: [made.id],
      }),
    });
    expect(bulk.status).toBe(200);
    const bulkBody = await bulk.json();
    const firstDetail = await (
      await ctx.app.request(`/api/v1/transactions/${first}`, {
        headers: headers(),
      })
    ).json();
    expect(
      firstDetail.history
        .filter((h: { batchId: string }) => h.batchId === bulkBody.batch)
        .every((h: { shared: boolean }) => h.shared),
    ).toBe(true);

    // A tag added on a pending row moves onto the posted row; undoing it still works.
    const pending = ctx.db
      .prepare(
        `INSERT INTO transactions(account_id,date,amount_cents,merchant,description,pending)
 VALUES(?,'2026-03-08',-4200,'Dinner','DINNER',1) RETURNING id`,
      )
      .pluck()
      .get(ids.checking) as string;
    const tagged = await (
      await ctx.app.request(`/api/v1/transactions/${pending}`, {
        method: "PATCH",
        headers: write,
        body: JSON.stringify({ tags: [made.id] }),
      })
    ).json();
    const posted = ctx.db
      .prepare(
        `INSERT INTO transactions(account_id,date,amount_cents,merchant,description,pending,pending_transaction_id)
 VALUES(?,'2026-03-09',-5000,'Dinner','DINNER NYC',0,?) RETURNING id`,
      )
      .pluck()
      .get(ids.checking, pending) as string;
    ctx.db
      .prepare(
        "UPDATE transaction_tags SET transaction_id=? WHERE transaction_id=? AND deleted_at IS NULL",
      )
      .run(posted, pending);
    const undo = await (
      await ctx.app.request("/api/v1/undo", {
        method: "POST",
        headers: write,
        body: JSON.stringify({ batchId: tagged.batch }),
      })
    ).json();
    expect(undo.skipped).toEqual([]);
    const postedDetail = await (
      await ctx.app.request(`/api/v1/transactions/${posted}`, {
        headers: headers(),
      })
    ).json();
    expect(postedDetail.tags).toEqual([]);
  } finally {
    ctx.close();
  }
});

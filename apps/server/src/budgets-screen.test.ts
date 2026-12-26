// What the Budgets screen asks of the API beyond single amounts.
import { expect, test } from "vitest";
import { headers, withApp } from "./test-app.ts";

const write = {
  ...headers({ origin: "http://localhost" }),
  "content-type": "application/json",
};

function setUp() {
  const ctx = withApp();
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await ctx.app.request("/api/v1" + path, {
      method,
      headers: method === "GET" ? headers() : write,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const ok = async (method: string, path: string, body?: unknown) => {
    const answer = await call(method, path, body);
    expect(answer.status, `${method} ${path}`).toBe(200);
    return answer.body;
  };
  return { ctx, call, ok };
}

async function household(ok: ReturnType<typeof setUp>["ok"]) {
  const group = await ok("POST", "/category-groups", { name: "Household" });
  const category = async (name: string) =>
    ok("POST", "/categories", { name, groupId: group.id });
  return {
    group,
    a: await category("Market"),
    b: await category("Bakery"),
  };
}

const budgetOf = (budgets: { items: { categoryId: string }[] }, id: string) =>
  budgets.items.find((i) => i.categoryId === id) as unknown as Record<
    string,
    unknown
  >;

test("one save sets an amount and rollover, and one Undo takes back both", async () => {
  const { ctx, ok, call } = setUp();
  try {
    const { group, a, b } = await household(ok);
    expect((await ok("GET", "/budgets?month=2026-03")).planned).toBe(false);
    await ok("PUT", `/budgets/${a.id}`, {
      month: "2026-05",
      amountCents: 700,
      scope: "from-now-on",
    });
    const saved = await ok("PUT", `/budgets/${a.id}`, {
      month: "2026-03",
      amountCents: 500,
      scope: "this-month",
      rollover: { mode: "on", month: "2026-03" },
    });
    expect(saved.planned).toBe(true);
    expect(budgetOf(saved, a.id)).toMatchObject({
      budgetCents: 500,
      leftCents: 500,
      source: "this-month",
      nextMonthCents: null,
      nextChangeMonth: "2026-05",
      rolloverStartMonth: "2026-03",
    });
    expect(saved.groups).toContainEqual({
      groupId: group.id,
      spentCents: 0,
      budgetedSpentCents: 0,
      limitCents: 500,
    });
    expect(budgetOf(saved, b.id)).toMatchObject({ budgeted: false });
    await ok("POST", "/undo", { batchId: saved.batch });
    const after = await ok("GET", "/budgets?month=2026-03");
    expect(budgetOf(after, a.id)).toMatchObject({
      budgeted: false,
      rolloverStartMonth: null,
    });
    expect(
      (await call("PUT", `/budgets/${a.id}`, { month: "2026-03" })).status,
    ).toBe(400);
  } finally {
    ctx.close();
  }
});

test("suggestions apply as one change, and bad lists change nothing", async () => {
  const { ctx, ok, call } = setUp();
  try {
    const { a, b } = await household(ok);
    const item = (categoryId: string, amountCents = 100) => ({
      categoryId,
      amountCents,
    });
    for (const items of [
      [],
      [item(a.id), item(a.id)],
      [item(a.id), item("missing")],
      [item(a.id), item(b.id, -1)],
      [item(a.id), item(b.id, 1.5)],
    ]) {
      const answer = await call("POST", "/budgets/apply", {
        month: "2026-03",
        items,
      });
      expect([400, 404]).toContain(answer.status);
    }
    expect((await ok("GET", "/budgets?month=2026-03")).planned).toBe(false);
    const applied = await ok("POST", "/budgets/apply", {
      month: "2026-03",
      items: [item(a.id, 100), item(b.id, 250)],
    });
    expect(budgetOf(applied, b.id)).toMatchObject({
      budgetCents: 250,
      source: "from-now-on",
      nextMonthCents: 250,
    });
    await ok("POST", "/undo", { batchId: applied.batch });
    expect((await ok("GET", "/budgets?month=2026-03")).planned).toBe(false);
  } finally {
    ctx.close();
  }
});

test("order is saved only for a complete list", async () => {
  const { ctx, ok, call } = setUp();
  try {
    const { group, a, b } = await household(ok);
    const names = async () =>
      (await ok("GET", `/category-groups/${group.id}`)).categories.map(
        (c: { name: string }) => c.name,
      );
    const path = `/category-groups/${group.id}/order`;
    for (const ids of [[a.id], [a.id, a.id], [a.id, "missing"], []])
      expect((await call("PUT", path, { ids })).status).toBe(400);
    expect(await names()).toEqual(["Market", "Bakery"]);
    const { batch } = await ok("PUT", path, { ids: [b.id, a.id] });
    expect(await names()).toEqual(["Bakery", "Market"]);
    await ok("POST", "/undo", { batchId: batch });
    expect(await names()).toEqual(["Market", "Bakery"]);

    const groups = (await ok("GET", "/category-groups?limit=100")).items.map(
      (g: { id: string }) => g.id,
    );
    await ok("PUT", "/category-groups/order", { ids: groups.toReversed() });
    expect((await ok("GET", "/category-groups?limit=100")).items[0].id).toBe(
      groups.at(-1),
    );
    expect(
      (await call("PUT", "/category-groups/order", { ids: [group.id] })).status,
    ).toBe(400);
  } finally {
    ctx.close();
  }
});

test("usage says what a merge would move", async () => {
  const { ctx, ok } = setUp();
  try {
    const { a, b } = await household(ok);
    expect(await ok("GET", `/categories/${a.id}/usage`)).toEqual({
      inUse: false,
      transactions: 0,
      recurrings: 0,
      rules: 0,
      restartsRollover: false,
      month: "2026-03",
      spentCents: 0,
      budgetCents: null,
      intoExcluded: false,
    });
    await ok("PUT", `/budgets/${a.id}`, {
      month: "2026-03",
      amountCents: 1,
      scope: "from-now-on",
    });
    await ok("PATCH", `/categories/${b.id}/rollover`, {
      mode: "on",
      month: "2026-01",
    });
    expect(
      await ok("GET", `/categories/${a.id}/usage?intoId=${b.id}`),
    ).toMatchObject({ inUse: true, restartsRollover: true });
  } finally {
    ctx.close();
  }
});

test("the month says how many days are left and what goes to bills", async () => {
  const { ctx, ok } = setUp();
  try {
    // The test app's today is 2026-03-10, a day that still counts.
    expect(await ok("GET", "/months/2026-03")).toMatchObject({
      daysLeft: 22,
      billsCents: 0,
    });
    expect((await ok("GET", "/months/2026-02")).daysLeft).toBe(0);
    expect((await ok("GET", "/months/2026-04")).daysLeft).toBe(30);
  } finally {
    ctx.close();
  }
});

test("the preview's figures are what the merge then does", async () => {
  const { ctx, ok } = setUp();
  try {
    const { a, b } = await household(ok);
    const db = ctx.db;
    const account = db
      .prepare("INSERT INTO accounts(kind) VALUES ('checking') RETURNING id")
      .pluck()
      .get();
    const add = (cents: number, extra: Record<string, unknown> = {}) => {
      const row = {
        account_id: account,
        date: "2026-03-02",
        amount_cents: cents,
        merchant: "Corner Cafe",
        category_id: a.id,
        ...extra,
      };
      const names = Object.keys(row);
      return db
        .prepare(
          `INSERT INTO transactions(${names}) VALUES(${names.map((n) => "@" + n)}) RETURNING id`,
        )
        .pluck()
        .get(row) as string;
    };
    add(-1000);
    add(-200, { excluded: 1 });
    add(-300, { deleted_at: "2026-03-03" });
    add(-400, { voided: 1 });
    const pending = add(-500, { pending: 1 });
    add(-550, { pending_transaction_id: pending });
    const parts = add(-900, { category_id: null });
    for (const [category, cents] of [
      [a.id, -600],
      [b.id, -300],
    ])
      db.prepare(
        "INSERT INTO transaction_splits(transaction_id,category_id,amount_cents) VALUES(?,?,?)",
      ).run(parts, category, cents);
    for (const [id, amountCents] of [
      [a.id, 5000],
      [b.id, 100],
    ])
      await ok("PUT", `/budgets/${id}`, {
        month: "2026-03",
        amountCents,
        scope: "from-now-on",
      });
    // Excluded, the source is in no figure of the month, yet it all moves.
    await ok("PATCH", `/categories/${a.id}`, { excluded: true });
    const usage = await ok(
      "GET",
      `/categories/${a.id}/usage?intoId=${b.id}&month=2026-03`,
    );
    expect(usage).toMatchObject({
      transactions: 4,
      spentCents: 2150,
      budgetCents: 5000,
      intoExcluded: false,
    });
    const before = budgetOf(await ok("GET", "/budgets?month=2026-03"), b.id);
    await ok("POST", `/categories/${a.id}/merge`, { intoId: b.id });
    const after = budgetOf(await ok("GET", "/budgets?month=2026-03"), b.id);
    expect(after.netSpendCents).toBe(
      (before.netSpendCents as number) + usage.spentCents,
    );
    expect(after.budgetCents).toBe(
      (before.budgetCents as number) + usage.budgetCents,
    );
  } finally {
    ctx.close();
  }
});

test("a removed budget can be undone, and what rolled over stays counted", async () => {
  const { ctx, ok } = setUp();
  try {
    const { group, a } = await household(ok);
    await ok("PUT", `/budgets/${a.id}`, {
      month: "2026-02",
      amountCents: 800,
      scope: "this-month",
      rollover: { mode: "on", month: "2026-02" },
    });
    // March has no amount of its own, only February's 800.
    const march = await ok("GET", "/budgets?month=2026-03");
    expect(budgetOf(march, a.id)).toMatchObject({
      budgeted: false,
      effectiveCents: 800,
    });
    expect(march.groups).toContainEqual(
      expect.objectContaining({ groupId: group.id, limitCents: 800 }),
    );
    const cleared = await ok(
      "DELETE",
      `/budgets/${a.id}?month=2026-02&scope=this-month`,
    );
    expect(budgetOf(cleared, a.id).budgeted).toBe(false);
    await ok("POST", "/undo", { batchId: cleared.batch });
    expect(
      budgetOf(await ok("GET", "/budgets?month=2026-02"), a.id).budgetCents,
    ).toBe(800);
  } finally {
    ctx.close();
  }
});

test("merge preview counts a matched refund in an excluded category", async () => {
  const { ctx, ok } = setUp();
  try {
    const { a, b } = await household(ok);
    const db = ctx.db;
    const account = db
      .prepare("INSERT INTO accounts(kind) VALUES ('checking') RETURNING id")
      .pluck()
      .get();
    const insert = db.prepare(
      `INSERT INTO transactions(account_id,date,amount_cents,merchant,category_id,excluded)
       VALUES(?,'2026-03-02',?,?,?,?)`,
    );
    // $100 purchase in `a` and its matched $100 refund, plus an explicitly excluded pair.
    insert.run(account, -10000, "Corner Shop", a.id, 0);
    insert.run(account, 10000, "Corner Shop", null, 0);
    insert.run(account, -4000, "Hidden Shop", a.id, 1);
    insert.run(account, 4000, "Hidden Shop", null, 0);
    // Excluding `a` triggers retype so the matched refund inherits exclusion from `a`.
    await ok("PATCH", `/categories/${a.id}`, { excluded: true });

    const usage = await ok(
      "GET",
      `/categories/${a.id}/usage?intoId=${b.id}&month=2026-03`,
    );
    expect(usage.spentCents).toBe(0);

    const before = budgetOf(await ok("GET", "/budgets?month=2026-03"), b.id);
    await ok("POST", `/categories/${a.id}/merge`, { intoId: b.id });
    const after = budgetOf(await ok("GET", "/budgets?month=2026-03"), b.id);
    expect(after.netSpendCents).toBe(
      (before.netSpendCents as number) + usage.spentCents,
    );
  } finally {
    ctx.close();
  }
});

test("overspending that rolls over says how many months of budget pay it back", async () => {
  const { ctx, ok } = setUp();
  try {
    const { a, b } = await household(ok);
    const account = ctx.db
      .prepare("INSERT INTO accounts(kind) VALUES ('checking') RETURNING id")
      .pluck()
      .get();
    const spend = ctx.db.prepare(
      `INSERT INTO transactions(account_id,date,amount_cents,merchant,category_id)
       VALUES(?,?,?,'Corner Shop',?)`,
    );
    for (const { id } of [a, b]) {
      await ok("PUT", `/budgets/${id}`, {
        month: "2026-02",
        amountCents: 10000,
        scope: "from-now-on",
      });
      spend.run(account, "2026-02-05", -15000, id);
      spend.run(account, "2026-03-05", -23969, id);
    }
    await ok("PATCH", `/categories/${a.id}/rollover`, {
      mode: "on",
      month: "2026-02",
    });
    const read = async (month: string, id: string) =>
      budgetOf(await ok("GET", `/budgets?month=${month}`), id);

    expect(await read("2026-03", a.id)).toMatchObject({
      rolloverInCents: -5000,
      leftCents: -18969,
      payoffMonths: 2,
    });
    // Overspent as well, but nothing is carried on.
    expect(await read("2026-03", b.id)).toMatchObject({
      leftCents: -13969,
      payoffMonths: null,
    });
    // February is over, and March already holds what it overspent.
    expect(await read("2026-02", a.id)).toMatchObject({
      leftCents: -5000,
      payoffMonths: null,
    });
    // April's own, smaller amount makes it take longer.
    await ok("PUT", `/budgets/${a.id}`, {
      month: "2026-04",
      amountCents: 2500,
      scope: "this-month",
    });
    expect((await read("2026-03", a.id)).payoffMonths).toBe(3);
    // More budget this month, and nothing is left to pay back.
    await ok("PUT", `/budgets/${a.id}`, {
      month: "2026-03",
      amountCents: 28969,
      scope: "this-month",
    });
    expect(await read("2026-03", a.id)).toMatchObject({
      leftCents: 0,
      payoffMonths: null,
    });
  } finally {
    ctx.close();
  }
});

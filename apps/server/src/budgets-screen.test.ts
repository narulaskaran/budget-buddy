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

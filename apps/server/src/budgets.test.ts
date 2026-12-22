import { expect, test } from "vitest";
import { readMonthSummary } from "@budget-buddy/db/budgets";
import { headers, withApp } from "./test-app.ts";

const write = {
  ...headers({ origin: "http://localhost" }),
  "content-type": "application/json",
};

test("month summary route equals the domain and writes need Origin", async () => {
  const ctx = withApp();
  try {
    const denied = await ctx.app.request("/api/v1/category-groups", {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({ name: "Household" }),
    });
    expect(denied.status).toBe(403);
    const created = await ctx.app.request("/api/v1/category-groups", {
      method: "POST",
      headers: write,
      body: JSON.stringify({ name: "Household" }),
    });
    expect(created.status).toBe(200);
    const group = await created.json();
    const category = await (
      await ctx.app.request("/api/v1/categories", {
        method: "POST",
        headers: write,
        body: JSON.stringify({ name: "Market", groupId: group.id }),
      })
    ).json();
    const budget = await ctx.app.request("/api/v1/budgets/" + category.id, {
      method: "PUT",
      headers: write,
      body: JSON.stringify({
        month: "2026-03",
        amountCents: 25000,
        scope: "from-now-on",
      }),
    });
    expect(budget.status).toBe(200);
    const summary = await (
      await ctx.app.request("/api/v1/months/2026-03", { headers: headers() })
    ).json();
    expect(summary).toEqual(readMonthSummary(ctx.db, "2026-03", "2026-03-10"));
    expect(summary.mode).toBe("budget");
    expect(summary.freeToSpendCents).toEqual(expect.any(Number));
    const bad = await ctx.app.request("/api/v1/months/2026-13", {
      headers: headers(),
    });
    expect(bad.status).toBe(400);
    const suggestions = await (
      await ctx.app.request("/api/v1/budgets/suggestions?month=2026-03", {
        headers: headers(),
      })
    ).json();
    expect(suggestions.applied).toBe(false);
    const afterSuggest = await (
      await ctx.app.request("/api/v1/budgets?month=2026-03", {
        headers: headers(),
      })
    ).json();
    expect(
      afterSuggest.items.find(
        (row: { categoryId: string }) => row.categoryId === category.id,
      ).budgetCents,
    ).toBe(25000);
    const listed = await (
      await ctx.app.request("/api/v1/budgets?month=2026-03", {
        headers: headers(),
      })
    ).json();
    expect(
      listed.items.find(
        (row: { categoryId: string }) => row.categoryId === category.id,
      ).budgetCents,
    ).toBe(25000);
  } finally {
    ctx.close();
  }
});

test("bad budget amounts and unknown categories are refused", async () => {
  const ctx = withApp();
  try {
    const missing = await ctx.app.request(
      "/api/v1/budgets/00000000-0000-7000-8000-000000000000",
      {
        method: "PUT",
        headers: write,
        body: JSON.stringify({
          month: "2026-03",
          amountCents: 100,
          scope: "from-now-on",
        }),
      },
    );
    expect(missing.status).toBe(404);
    const groups = await (
      await ctx.app.request("/api/v1/category-groups?limit=1", {
        headers: headers(),
      })
    ).json();
    const categoryId = groups.items[0].categories[0].id;
    const fraction = await ctx.app.request("/api/v1/budgets/" + categoryId, {
      method: "PUT",
      headers: write,
      body: JSON.stringify({
        month: "2026-03",
        amountCents: 10.5,
        scope: "this-month",
      }),
    });
    expect(fraction.status).toBe(400);
  } finally {
    ctx.close();
  }
});

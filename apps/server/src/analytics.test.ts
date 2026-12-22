import { expect, test } from "vitest";
import { analyze } from "@budget-buddy/db/analytics";
import { headers, withApp } from "./test-app.ts";

test("one route answers each kind as the engine does, and refuses the rest", async () => {
  const ctx = withApp();
  try {
    const post = (body: unknown, more: Record<string, string> = {}) =>
      ctx.app.request("/api/v1/analytics", {
        method: "POST",
        headers: {
          ...headers({ origin: "http://localhost", ...more }),
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      });
    for (const body of [
      {
        kind: "query",
        measure: "count",
        range: { last: 3, unit: "month" },
        groupBy: ["category", "month"],
        compare: "previous-period",
        limit: 2,
        filters: { types: ["regular"] },
      },
      { kind: "cash-flow", range: { from: "2026-01-01", to: "2026-03-31" } },
      { kind: "overview" },
      { kind: "unusual" },
    ]) {
      const response = await post(body);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(
        analyze(ctx.db, body, "2026-03-10"),
      );
    }
    for (const body of [
      { kind: "query", measure: "spending" },
      { kind: "overview", extra: 1 },
      {
        kind: "query",
        measure: "spending",
        range: { from: "2026-02-30", to: "2026-03-01" },
      },
    ]) {
      const response = await post(body);
      expect(response.status).toBe(400);
      expect((await response.json()).error.code).toBe("validation_error");
    }
    const elsewhere = await post(
      { kind: "overview" },
      { origin: "http://other.test" },
    );
    expect(elsewhere.status).toBe(403);
    const noOrigin = await ctx.app.request("/api/v1/analytics", {
      method: "POST",
      headers: { host: "localhost", "content-type": "application/json" },
      body: JSON.stringify({ kind: "overview" }),
    });
    expect(noOrigin.status).toBe(403);
    const badHost = await post({ kind: "overview" }, { host: "evil.example" });
    expect(badHost.status).toBe(403);
  } finally {
    ctx.close();
  }
});

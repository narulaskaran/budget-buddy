import { expect, test } from "vitest";
import { detectAll } from "@budget-buddy/db/recurring";
import { headers, withApp } from "./test-app.ts";

const writeHeaders = () =>
  headers({ origin: "http://localhost", "content-type": "application/json" });

test("recurring routes list, edit, skip and reject bad input", async () => {
  const ctx = withApp({
    seed(db) {
      const account = db
        .prepare(
          "INSERT INTO accounts(kind,name) VALUES('checking','Household') RETURNING id",
        )
        .pluck()
        .get() as string;
      for (const date of ["2026-01-01", "2026-02-01", "2026-03-01"])
        db.prepare(
          "INSERT INTO transactions(account_id,date,amount_cents,merchant,description) VALUES(?,?,?,?,?)",
        ).run(account, date, -150000, "Apartment Rent", "Apartment Rent");
      detectAll(db, "2026-03-10");
    },
  });
  try {
    const list = await ctx.app.request("/api/v1/recurrings", {
      headers: headers(),
    });
    expect(list.status).toBe(200);
    const body = await list.json();
    expect(body.items).toHaveLength(1);
    expect(body.items[0].amountCents).toBe(-150000);
    const id = body.items[0].id as string;

    const summary = await ctx.app.request(
      "/api/v1/recurrings/summary?month=2026-03",
      { headers: headers() },
    );
    expect(summary.status).toBe(200);
    const month = await summary.json();
    expect(month.paid.length).toBeGreaterThan(0);
    expect(month.yearly.totalCents).toBe(-1_800_000);

    const patched = await ctx.app.request(`/api/v1/recurrings/${id}`, {
      method: "PATCH",
      headers: writeHeaders(),
      body: JSON.stringify({ name: "Home rent", amountCents: -150000.5 }),
    });
    expect(patched.status).toBe(400);

    const renamed = await ctx.app.request(`/api/v1/recurrings/${id}`, {
      method: "PATCH",
      headers: writeHeaders(),
      body: JSON.stringify({ name: "Home rent" }),
    });
    expect(renamed.status).toBe(200);
    expect((await renamed.json()).name).toBe("Home rent");

    const detail = await ctx.app.request(`/api/v1/recurrings/${id}`, {
      headers: headers(),
    });
    const bill = await detail.json();
    const open = bill.occurrences.find(
      (o: { status: string }) =>
        o.status === "expected" || o.status === "overdue",
    );
    if (open) {
      const skipped = await ctx.app.request(
        `/api/v1/recurring-occurrences/${open.id}/skip`,
        { method: "POST", headers: writeHeaders() },
      );
      expect(skipped.status).toBe(200);
    }

    const missing = await ctx.app.request(
      "/api/v1/recurrings/00000000-0000-7000-8000-000000000000",
      { headers: headers() },
    );
    expect(missing.status).toBe(404);

    const badMonth = await ctx.app.request(
      "/api/v1/recurrings/summary?month=2026-13",
      { headers: headers() },
    );
    expect(badMonth.status).toBe(400);

    const badDate = await ctx.app.request(`/api/v1/recurrings/${id}`, {
      method: "PATCH",
      headers: writeHeaders(),
      body: JSON.stringify({ nextDate: "2026-02-30" }),
    });
    expect(badDate.status).toBe(400);

    const badCategory = await ctx.app.request(`/api/v1/recurrings/${id}`, {
      method: "PATCH",
      headers: writeHeaders(),
      body: JSON.stringify({
        categoryId: "00000000-0000-7000-8000-000000000099",
      }),
    });
    expect(badCategory.status).toBe(404);

    expect(
      month.paid.every((row: { credit: boolean }) => "credit" in row),
    ).toBe(true);

    ctx.db
      .prepare("UPDATE recurrings SET decision='dismissed' WHERE id=?")
      .run(id);
    const dismissed = await ctx.app.request(
      `/api/v1/recurrings/${id}/confirm`,
      { method: "POST", headers: writeHeaders() },
    );
    expect(dismissed.status).toBe(409);
  } finally {
    ctx.close();
  }
});

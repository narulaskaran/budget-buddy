import { expect, test } from "vitest";
import { headers, withApp } from "./test-app.ts";

const writeHeaders = () =>
  headers({ origin: "http://localhost", "content-type": "application/json" });

test("scheduled charges are made, listed, changed, matched and taken back over the API", async () => {
  const ctx = withApp();
  try {
    const send = (method: string, path: string, body?: unknown) =>
      ctx.app.request("/api/v1" + path, {
        method,
        headers: method === "GET" ? headers() : writeHeaders(),
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const account = ctx.db
      .prepare(
        "INSERT INTO accounts(kind,name) VALUES('checking','Household') RETURNING id",
      )
      .pluck()
      .get() as string;

    const made = await send("POST", "/scheduled-charges", {
      merchant: "ConEd",
      amountCents: 13_452,
      dueDate: "2026-03-14",
    });
    expect(made.status).toBe(200);
    const charge = await made.json();
    expect(charge).toMatchObject({
      merchant: "ConEd",
      amountCents: -13_452,
      state: "expected",
      already: false,
    });
    expect(charge.batch).toBeTruthy();

    const list = await (await send("GET", "/scheduled-charges")).json();
    expect(list.items.map((c: { id: string }) => c.id)).toEqual([charge.id]);

    // It counts in the month, and says so on the overview and the bills page.
    const month = await (
      await send("GET", "/recurrings/summary?month=2026-03")
    ).json();
    expect(month.stillToComeCents).toBe(-13_452);
    expect(month.scheduled).toHaveLength(1);
    const page = await (await send("GET", "/overview")).json();
    expect(page.bills).toEqual([
      expect.objectContaining({
        name: "ConEd",
        scheduled: true,
        recurringId: "",
        amountCents: -13_452,
      }),
    ]);

    const patched = await send("PATCH", `/scheduled-charges/${charge.id}`, {
      amountCents: 14_000,
      note: "Revised",
    });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({
      amountCents: -14_000,
      note: "Revised",
    });

    // Bad input is said, field by field.
    const bad = await send("PATCH", `/scheduled-charges/${charge.id}`, {
      dueDate: "2026-02-30",
    });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.fields).toHaveProperty("dueDate");
    const zero = await send("POST", "/scheduled-charges", {
      merchant: "Water",
      amountCents: 0,
      dueDate: "2026-03-20",
    });
    expect(zero.status).toBe(400);
    expect((await zero.json()).error.fields).toHaveProperty("amountCents");
    // A second ConEd that week is the same charge, changed.
    const twice = await send("POST", "/scheduled-charges", {
      merchant: "ConEd",
      amountCents: 9_900,
      dueDate: "2026-03-15",
    });
    expect(twice.status).toBe(409);
    expect(
      (await send("PATCH", `/scheduled-charges/${"x".repeat(36)}`, {})).status,
    ).toBe(400);
    expect(
      (
        await send(
          "PATCH",
          "/scheduled-charges/01900000-0000-7000-8000-000000000000",
          { note: "a" },
        )
      ).status,
    ).toBe(404);

    // By hand: the bank called it something else, and took another amount.
    const tx = ctx.db
      .prepare(
        "INSERT INTO transactions(account_id,date,amount_cents,merchant,description) VALUES(?,?,?,?,?) RETURNING id",
      )
      .pluck()
      .get(
        account,
        "2026-03-15",
        -14_200,
        "Utility 4471",
        "Utility 4471",
      ) as string;
    const matched = await send(
      "POST",
      `/scheduled-charges/${charge.id}/reconcile`,
      { transactionId: tx },
    );
    expect(matched.status).toBe(200);
    expect(await matched.json()).toMatchObject({
      state: "matched",
      matched: { transactionId: tx, amountCents: -14_200 },
    });
    expect(
      (await send("POST", `/scheduled-charges/${charge.id}/cancel`)).status,
    ).toBe(409);
    const now = await (
      await send("GET", "/recurrings/summary?month=2026-03")
    ).json();
    expect(now.stillToComeCents).toBe(0);

    // A charge taken back leaves the list, and can be asked for by name.
    const second = await (
      await send("POST", "/scheduled-charges", {
        merchant: "Water Board",
        amountCents: 4_000,
        dueDate: "2026-03-30",
      })
    ).json();
    const gone = await send("POST", `/scheduled-charges/${second.id}/cancel`);
    expect(gone.status).toBe(200);
    const goneBatch = (await gone.json()).batch as string;
    expect(
      (await (await send("GET", "/scheduled-charges")).json()).items,
    ).toEqual([]);
    expect(
      (
        await (await send("GET", "/scheduled-charges?state=cancelled")).json()
      ).items.map((c: { id: string }) => c.id),
    ).toEqual([second.id]);

    // Undoing the cancel brings it back.
    const undone = await send("POST", "/undo", { batchId: goneBatch });
    expect(undone.status).toBe(200);
    expect(
      (await (await send("GET", "/scheduled-charges")).json()).items,
    ).toHaveLength(1);
  } finally {
    ctx.close();
  }
});

test("a charge that never arrives is on the overview, with how late it is", async () => {
  const ctx = withApp({ today: () => "2026-03-20" });
  try {
    await ctx.app.request("/api/v1/scheduled-charges", {
      method: "POST",
      headers: writeHeaders(),
      body: JSON.stringify({
        merchant: "ConEd",
        amountCents: 13_452,
        dueDate: "2026-03-14",
      }),
    });
    const page = await (
      await ctx.app.request("/api/v1/overview", { headers: headers() })
    ).json();
    expect(page.missedCharges).toEqual([
      expect.objectContaining({
        merchant: "ConEd",
        amountCents: -13_452,
        dueDate: "2026-03-14",
        daysLate: 6,
      }),
    ]);
  } finally {
    ctx.close();
  }
});

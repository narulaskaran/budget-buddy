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

test("every change hands back a batch that Undo takes back", async () => {
  const ctx = withApp({
    seed(db) {
      const account = db
        .prepare(
          "INSERT INTO accounts(kind,name) VALUES('checking','Household') RETURNING id",
        )
        .pluck()
        .get() as string;
      const add = db.prepare(
        "INSERT INTO transactions(account_id,date,amount_cents,merchant,description) VALUES(?,?,?,?,?)",
      );
      for (const date of ["2026-01-01", "2026-02-01", "2026-03-01"])
        add.run(account, date, -150000, "Apartment Rent", "Apartment Rent");
      for (const date of ["2026-01-05", "2026-02-05"])
        add.run(account, date, -4000, "Book Club", "Book Club");
      for (const date of ["2026-01-09", "2026-02-09", "2026-03-09"])
        add.run(account, date, 250000, "Employer", "Employer");
      detectAll(db, "2026-03-10");
    },
  });
  const send = (path: string, body?: object, method = "POST") =>
    ctx.app.request(path, {
      method,
      headers: writeHeaders(),
      body: body && JSON.stringify(body),
    });
  const get = async (path: string) =>
    (await ctx.app.request(path, { headers: headers() })).json();
  const list = async () =>
    (await get("/api/v1/recurrings")).items as {
      id: string;
      name: string;
      decision: string;
      amountCents: number;
    }[];
  const month = () => get("/api/v1/recurrings/summary?month=2026-03");
  const undone = async (response: Response) => {
    expect(response.status).toBe(200);
    const { batch } = await response.json();
    expect(batch).toEqual(expect.any(String));
    const result = await send("/api/v1/undo", { batchId: batch });
    expect((await result.json()).skipped).toEqual([]);
  };
  try {
    const before = await list();
    const rent = before.find((b) => b.name === "Apartment Rent")!;
    const club = before.find((b) => b.name === "Book Club")!;
    expect(club.decision).toBe("suggested");

    const { items } = await get("/api/v1/recurrings/suggestions");
    expect(items).toHaveLength(1);
    expect(items[0].reason).toBe(
      "Charged twice, about a month apart. Only two so far, so we’re asking.",
    );
    expect(
      items[0].charges.map((c: { amountCents: number }) => c.amountCents),
    ).toEqual([-4000, -4000]);

    // Income is not a bill: it is on the timeline but not still to come.
    const start = await month();
    expect(
      start.upcoming.some((o: { name: string }) => o.name === "Employer"),
    ).toBe(false);
    expect(start.stillToComeCents).toBe(0);
    expect(start.paid[0].paidCents).toEqual(expect.any(Number));
    const detail = await get(`/api/v1/recurrings/${rent.id}`);
    expect(detail.charges).toHaveLength(3);

    for (const action of ["confirm", "dismiss"])
      await undone(await send(`/api/v1/recurrings/${club.id}/${action}`));
    expect((await list()).find((b) => b.id === club.id)!.decision).toBe(
      "suggested",
    );

    await undone(await send(`/api/v1/recurrings/${rent.id}/stop`));
    await undone(
      await send(
        `/api/v1/recurrings/${rent.id}`,
        { name: "Home", expectedCreditCents: 50000 },
        "PATCH",
      ),
    );
    const made = await send("/api/v1/recurrings", {
      name: "Window Cleaner",
      amountCents: -2500,
      interval: "monthly",
      nextDate: "2026-03-22",
    });
    const added = await made.clone().json();
    expect(added.nextDate).toBe("2026-03-22");
    expect((await month()).stillToComeCents).toBe(-2500);
    await undone(made);
    expect(await list()).toEqual(before);
    expect((await month()).stillToComeCents).toBe(0);

    for (const bad of [
      { amountCents: 0 },
      { amountCents: -2_000_000_000_000 },
      { amountCents: -2500, expectedCreditCents: -100 },
      { amountCents: -2500, expectedCreditCents: 3000 },
      { amountCents: -2500, expectedCreditCents: 2_000_000_000_000 },
      { amountCents: 2500, expectedCreditCents: 100 },
      { amountCents: -2500, nextDate: "2026-02-30" },
      { amountCents: -2500, name: "  " },
      { amountCents: -25.5 },
    ]) {
      const response = await send("/api/v1/recurrings", {
        name: "Window Cleaner",
        interval: "monthly",
        nextDate: "2026-03-22",
        ...bad,
      });
      expect(response.status, JSON.stringify(bad)).toBe(400);
    }
    for (const badPatch of [
      { expectedCreditCents: -1 },
      { expectedCreditCents: 200000 },
      { expectedCreditCents: 2_000_000_000_000 },
      { amountCents: -2_000_000_000_000 },
      { name: "   " },
      { bogus: 1 },
    ]) {
      const response = await send(
        `/api/v1/recurrings/${rent.id}`,
        badPatch,
        "PATCH",
      );
      expect(response.status, JSON.stringify(badPatch)).toBe(400);
    }
    expect(
      (
        await send("/api/v1/recurrings", {
          transactionId: "00000000-0000-7000-8000-000000000099",
        })
      ).status,
    ).toBe(404);
    const accountId = ctx.db
      .prepare("SELECT id FROM accounts LIMIT 1")
      .pluck()
      .get() as string;
    const zeroTx = ctx.db
      .prepare(
        "INSERT INTO transactions(account_id,date,amount_cents,merchant,description) VALUES(?,'2026-03-05',0,'Zero','Zero') RETURNING id",
      )
      .pluck()
      .get(accountId) as string;
    const voidTx = ctx.db
      .prepare(
        "INSERT INTO transactions(account_id,date,amount_cents,merchant,description,voided) VALUES(?,'2026-03-05',-1000,'Voided','Voided',1) RETURNING id",
      )
      .pluck()
      .get(accountId) as string;
    expect(
      (await send("/api/v1/recurrings", { transactionId: zeroTx })).status,
    ).toBe(400);
    expect(
      (await send("/api/v1/recurrings", { transactionId: voidTx })).status,
    ).toBe(404);
    expect(await list()).toEqual(before);
  } finally {
    ctx.close();
  }
});

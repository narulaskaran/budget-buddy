import { expect, test } from "vitest";
import { headers, withApp } from "./test-app.ts";

const writeHeaders = () =>
  headers({ origin: "http://localhost", "content-type": "application/json" });

test("account routes group, hide, and keep bank names", async () => {
  const ctx = withApp({
    seed(db) {
      db.prepare("INSERT INTO connections(environment) VALUES('mock')").run();
      db.prepare(
        "INSERT INTO accounts(connection_id,provider_id,kind,name,balance_cents,credit_limit_cents,as_of,currency) SELECT id,'card','credit','Cash Rewards',-200000,800000,'2026-03-08','USD' FROM connections",
      ).run();
      db.prepare(
        "INSERT INTO accounts(kind,name,balance_cents,currency) VALUES('checking','Household',150000,'USD')",
      ).run();
      db.prepare(
        "INSERT INTO accounts(kind,name,balance_cents,currency) VALUES('checking','Wallet',64000,'EUR')",
      ).run();
    },
  });
  try {
    const grouped = await ctx.app.request("/api/v1/account-groups", {
      headers: headers(),
    });
    expect(grouped.status).toBe(200);
    const body = await grouped.json();
    expect(body.groups.map((group: { kind: string }) => group.kind)).toEqual([
      "checking",
      "credit",
    ]);
    expect(body.notice.foreignCurrencies).toBe(true);
    const card = body.groups.find(
      (group: { kind: string }) => group.kind === "credit",
    ).items[0];
    expect(card.utilisation).toBe(0.25);
    expect(card.asOf).toBe("2026-03-08");

    const renamed = await ctx.app.request("/api/v1/accounts/" + card.id, {
      method: "PATCH",
      headers: writeHeaders(),
      body: JSON.stringify({ userName: "Everyday card" }),
    });
    expect(renamed.status).toBe(200);
    const renamedBody = await renamed.json();
    expect(renamedBody.account.name).toBe("Cash Rewards");
    expect(renamedBody.account.userName).toBe("Everyday card");

    const hidden = await ctx.app.request("/api/v1/accounts/" + card.id, {
      method: "PATCH",
      headers: writeHeaders(),
      body: JSON.stringify({ hidden: true }),
    });
    expect(hidden.status).toBe(200);
    const listed = await (
      await ctx.app.request("/api/v1/accounts", { headers: headers() })
    ).json();
    expect(
      listed.items.some((item: { id: string }) => item.id === card.id),
    ).toBe(false);

    const overwrite = await ctx.app.request("/api/v1/accounts/" + card.id, {
      method: "PATCH",
      headers: writeHeaders(),
      body: JSON.stringify({ balanceCents: 1 }),
    });
    expect(overwrite.status).toBe(400);
    expect(await overwrite.json()).toMatchObject({
      error: { message: "Bank data cannot be overwritten." },
    });
    const closed = await ctx.app.request("/api/v1/accounts/" + card.id, {
      method: "PATCH",
      headers: writeHeaders(),
      body: JSON.stringify({ closed: true }),
    });
    expect(closed.status).toBe(200);
    const openOnly = await (
      await ctx.app.request("/api/v1/account-groups?includeClosed=false", {
        headers: headers(),
      })
    ).json();
    expect(
      openOnly.groups.some(
        (group: { kind: string }) => group.kind === "credit",
      ),
    ).toBe(false);

    const created = await ctx.app.request("/api/v1/accounts", {
      method: "POST",
      headers: writeHeaders(),
      body: JSON.stringify({
        kind: "property",
        name: "Home",
        balanceCents: 25000000,
        asOf: "2026-03-01",
      }),
    });
    expect(created.status).toBe(201);
    const home = await created.json();
    const dated = await ctx.app.request(
      "/api/v1/accounts/" + home.account.id + "/balances",
      {
        method: "PUT",
        headers: writeHeaders(),
        body: JSON.stringify({ date: "2026-03-10", balanceCents: 25100000 }),
      },
    );
    expect(dated.status).toBe(200);

    const worth = await (
      await ctx.app.request("/api/v1/net-worth", { headers: headers() })
    ).json();
    expect(worth.foreignAccountIds).toHaveLength(1);
    expect(worth.totalCents).toBe(150000 - 200000 + 25100000);

    const history = await ctx.app.request(
      "/api/v1/net-worth/history?interval=month&from=2026-03-01&to=2026-03-10",
      { headers: headers() },
    );
    expect(history.status).toBe(200);

    const badDate = await ctx.app.request(
      "/api/v1/net-worth/history?from=2026-02-29",
      { headers: headers() },
    );
    expect(badDate.status).toBe(400);
    const yearZero = await ctx.app.request(
      "/api/v1/net-worth/history?from=0000-01-01",
      { headers: headers() },
    );
    expect(yearZero.status).toBe(400);
    expect(await yearZero.json()).toMatchObject({
      error: { fields: { from: "Enter a real calendar date." } },
    });

    const getWrite = await ctx.app.request("/api/v1/accounts", {
      method: "GET",
      headers: headers(),
    });
    expect(getWrite.status).toBe(200);
  } finally {
    ctx.close();
  }
});

test("holdings and investment transactions are listed separately", async () => {
  const ctx = withApp({
    seed(db) {
      const connection = db
        .prepare(
          "INSERT INTO connections(environment) VALUES('mock') RETURNING id",
        )
        .pluck()
        .get();
      const account = db
        .prepare(
          "INSERT INTO accounts(connection_id,provider_id,kind,name,balance_cents,currency) VALUES(?,'inv','investment','Brokerage',1000000,'USD') RETURNING id",
        )
        .pluck()
        .get(connection);
      const security = db
        .prepare(
          "INSERT INTO securities(connection_id,provider_id,name,ticker) VALUES(?,'sec','Index Fund','DEMOX') RETURNING id",
        )
        .pluck()
        .get(connection);
      db.prepare(
        "INSERT INTO holding_snapshots(account_id,date,security_id,quantity,price_cents,value_cents,cost_basis_cents) VALUES(?,'2026-03-10',?,'10',9500,95000,80000)",
      ).run(account, security);
      db.prepare(
        "INSERT INTO investment_transactions(account_id,connection_id,provider_id,date,amount_cents,action) VALUES(?,?,?,'2026-03-09',-10000,'buy')",
      ).run(account, connection, "buy-1");
    },
  });
  try {
    const holdings = await (
      await ctx.app.request("/api/v1/holdings", { headers: headers() })
    ).json();
    expect(holdings.items[0].gainCents).toBe(15000);
    const worth = await (
      await ctx.app.request("/api/v1/net-worth", { headers: headers() })
    ).json();
    expect(worth.totalCents).toBe(1000000);
    const investments = await (
      await ctx.app.request("/api/v1/investment-transactions", {
        headers: headers(),
      })
    ).json();
    expect(investments.items).toHaveLength(1);
    expect(investments.items[0].action).toBe("buy");
  } finally {
    ctx.close();
  }
});

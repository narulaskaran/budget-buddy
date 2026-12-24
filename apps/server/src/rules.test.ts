import { expect, test } from "vitest";
import type { Db } from "@budget-buddy/db/database";
import { headers, withApp } from "./test-app.ts";

const read = { headers: headers() };
const write = {
  ...headers({ origin: "http://localhost" }),
  "content-type": "application/json",
};

function seed(db: Db) {
  const one = (sql: string, ...args: unknown[]) =>
    db
      .prepare(sql + " RETURNING id")
      .pluck()
      .get(...args) as string;
  const account = one("INSERT INTO accounts(kind) VALUES('checking')");
  const group = one("INSERT INTO category_groups(name) VALUES('Living')");
  one("INSERT INTO categories(name,group_id) VALUES('Food',?)", group);
  one(
    "INSERT INTO transactions(account_id,date,amount_cents,merchant,description) VALUES(?,'2026-03-01',-500,'Cafe','CAFE')",
    account,
  );
}

test("rules can be written, previewed, applied, undone and removed", async () => {
  const api = withApp({ seed });
  try {
    const call = async (method: string, path: string, body?: unknown) => {
      const response = await api.app.request("/api/v1" + path, {
        method,
        ...(method === "GET" ? read : { headers: write }),
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    };
    const food = api.db
      .prepare("SELECT id FROM categories WHERE name='Food'")
      .pluck()
      .get() as string;
    const definition = {
      name: "Cafe is food",
      conditions: { all: [{ field: "merchant", op: "eq", value: "cafe" }] },
      actions: { categoryId: food },
    };

    const draft = await call("POST", "/rules/preview", { rule: definition });
    expect(draft).toMatchObject({ status: 200, body: { count: 1 } });

    const created = await call("POST", "/rules", definition);
    expect(created.status).toBe(200);
    const id = (created.body as { id: string }).id;
    const second = (await call("POST", "/rules", definition)).body as {
      id: string;
    };
    expect(await call("GET", "/rules?limit=1")).toMatchObject({
      status: 200,
      body: { items: [{ id, enabled: true }] },
    });

    expect(
      (await call("PUT", "/rules/order", { ids: [second.id, id] })).status,
    ).toBe(200);
    expect(await call("PUT", "/rules/order", { ids: [id] })).toMatchObject({
      status: 400,
      body: { error: { fields: { ids: expect.any(String) } } },
    });
    expect(
      await call("PATCH", `/rules/${second.id}`, { enabled: false }),
    ).toMatchObject({ status: 200 });
    expect(await call("GET", `/rules/${second.id}`)).toMatchObject({
      body: { enabled: false, priority: 1 },
    });

    const { token } = (await call("POST", "/rules/preview", {})).body as {
      token: string;
    };
    expect(await call("POST", "/rules/apply", { token: "old" })).toMatchObject({
      status: 409,
      body: { error: { code: "conflict" } },
    });
    const applied = await call("POST", "/rules/apply", { token });
    expect(applied).toMatchObject({ status: 200, body: { count: 1 } });
    const category = () =>
      api.db.prepare("SELECT category_id FROM transactions").pluck().get();
    expect(category()).toBe(food);
    // The rule that is off is not counted.
    expect(await call("GET", "/rules/counts")).toEqual({
      status: 200,
      body: { items: [{ id, matched: 1, applied: 1 }] },
    });
    const { batch } = applied.body as { batch: string };
    expect((await call("POST", "/undo", { batchId: batch })).status).toBe(200);
    expect(category()).toBeNull();

    for (const [body, field] of [
      [{ ...definition, conditions: { all: [] } }, "conditions"],
      [{ ...definition, actions: {} }, "actions"],
      [
        {
          ...definition,
          conditions: {
            all: [{ field: "description", op: "matches", value: "[" }],
          },
        },
        "conditions.all.0.value",
      ],
    ] as const)
      expect(await call("POST", "/rules", body)).toMatchObject({
        status: 400,
        body: { error: { fields: { [field]: expect.any(String) } } },
      });
    expect(
      (await call("POST", "/rules", { ...definition, extra: 1 })).status,
    ).toBe(400);

    expect((await call("DELETE", `/rules/${id}`)).status).toBe(200);
    expect((await call("GET", `/rules/${id}`)).status).toBe(404);
    expect((await call("DELETE", `/rules/${id}`)).status).toBe(404);

    const blocked = await api.app.request("/api/v1/rules", {
      method: "POST",
      headers: { ...write, origin: "http://elsewhere.example" },
      body: JSON.stringify(definition),
    });
    expect(blocked.status).toBe(403);
  } finally {
    api.close();
  }
});

test("a rule saved with a preview's token changes the past in the same step", async () => {
  const api = withApp({ seed });
  try {
    const post = async (path: string, body: unknown) => {
      const response = await api.app.request("/api/v1" + path, {
        method: "POST",
        headers: write,
        body: JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    };
    const row = () =>
      api.db
        .prepare("SELECT rule_type type, reviewed FROM transactions")
        .get() as { type: string | null; reviewed: number };
    const rules = () =>
      api.db
        .prepare("SELECT count(*) FROM rules WHERE deleted_at IS NULL")
        .pluck()
        .get();
    const rule = {
      name: "Cafe is a transfer",
      conditions: { all: [{ field: "merchant", op: "eq", value: "Cafe" }] },
      actions: { type: "transfer", reviewed: true },
    };
    const { token } = (await post("/rules/preview", { rule })).body as {
      token: string;
    };

    // A token for something else writes nothing, not even the rule.
    expect(await post("/rules", { ...rule, token: "old" })).toMatchObject({
      status: 409,
      body: { error: { code: "conflict" } },
    });
    expect(rules()).toBe(0);
    expect(row()).toEqual({ type: null, reviewed: 0 });

    const made = await post("/rules", { ...rule, token });
    expect(made).toMatchObject({ status: 200, body: { count: 1 } });
    expect(rules()).toBe(1);
    expect(row()).toEqual({ type: "transfer", reviewed: 1 });

    const { batch } = made.body as { batch: string };
    expect(await post("/undo", { batchId: batch })).toMatchObject({
      status: 200,
      body: { skipped: [] },
    });
    expect(rules()).toBe(0);
    expect(row()).toEqual({ type: null, reviewed: 0 });
  } finally {
    api.close();
  }
});

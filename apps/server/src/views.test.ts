import { expect, test } from "vitest";
import { edit } from "@budget-buddy/db/audit";
import type { Db } from "@budget-buddy/db/database";
import { headers, withApp } from "./test-app.ts";

function seed(db: Db) {
  const one = (sql: string, ...args: unknown[]) =>
    db
      .prepare(sql + " RETURNING id")
      .pluck()
      .get(...args) as string;
  const account = one("INSERT INTO accounts(kind) VALUES('checking')");
  const group = one("INSERT INTO category_groups(name) VALUES('Living')");
  const food = one(
    "INSERT INTO categories(name,group_id) VALUES('Food',?)",
    group,
  );
  for (const [date, cents] of [
    ["2026-01-20", -300],
    ["2026-02-05", -400],
    ["2026-03-01", -500],
  ])
    one(
      "INSERT INTO transactions(account_id,date,amount_cents,merchant,description,category_id) VALUES(?,?,?,'Cafe','CAFE',?)",
      account,
      date,
      cents,
      food,
    );
}

function client(today = "2026-03-10") {
  const now = { today };
  const api = withApp({ seed, today: () => now.today });
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await api.app.request("/api/v1" + path, {
      method,
      headers:
        method === "GET"
          ? headers()
          : {
              ...headers({ origin: "http://localhost" }),
              "content-type": "application/json",
            },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  return { ...api, call, now };
}

const query = {
  measure: "spending",
  range: { last: 1, unit: "month", until: "last" },
  groupBy: ["category"],
};

test("a view is saved, changed, copied, deleted and undone", async () => {
  const { call, close } = client();
  try {
    const made = await call("POST", "/views", {
      name: " Food ",
      show: "bars",
      query,
    });
    expect(made).toMatchObject({
      status: 200,
      body: { view: { name: "Food", show: "bars", query, missing: [] } },
    });
    const { id } = made.body.view;
    const changed = await call("PATCH", `/views/${id}`, {
      name: "Eating",
      show: "donut",
    });
    expect(changed.body.view).toMatchObject({
      name: "Eating",
      show: "donut",
      query,
    });
    await call("POST", "/undo", { batchId: changed.body.batch });
    expect((await call("GET", `/views/${id}`)).body).toEqual(made.body.view);

    const copy = await call("POST", "/views", {
      name: "Food copy",
      show: "bars",
      query,
    });
    expect(
      (await call("GET", "/views")).body.items.map(
        (v: { name: string }) => v.name,
      ),
    ).toEqual(["Food", "Food copy"]);
    const gone = await call("DELETE", `/views/${id}`);
    expect((await call("GET", `/views/${id}`)).status).toBe(404);
    expect((await call("PATCH", `/views/${id}`, { name: "x" })).status).toBe(
      404,
    );
    expect((await call("DELETE", `/views/${id}`)).status).toBe(404);
    await call("POST", "/undo", { batchId: gone.body.batch });
    expect((await call("GET", `/views/${id}`)).body).toEqual(made.body.view);
    // Undoing the save takes the copy away again.
    await call("POST", "/undo", { batchId: copy.body.batch });
    expect((await call("GET", "/views")).body.items).toHaveLength(1);
  } finally {
    close();
  }
});

test("relative dates are kept as asked and move with the calendar", async () => {
  const { call, close, now } = client();
  try {
    const { body } = await call("POST", "/views", {
      name: "Last month",
      show: "bars",
      query,
    });
    const answer = async () => {
      const view = (await call("GET", `/views/${body.view.id}`)).body;
      const asked = await call("POST", "/analytics", {
        kind: "query",
        ...view.query,
      });
      return [asked.body.range.from, asked.body.total];
    };
    expect(await answer()).toEqual(["2026-02-01", 400]);
    now.today = "2026-04-02";
    expect(await answer()).toEqual(["2026-03-01", 500]);
  } finally {
    close();
  }
});

test("what the engine or the drawing can't do is refused, by field", async () => {
  const { call, close } = client();
  try {
    const wrong = async (change: object, field: string) => {
      const { status, body } = await call("POST", "/views", {
        name: "A",
        show: "bars",
        query,
        ...change,
      });
      expect(status).toBe(400);
      expect(Object.keys(body.error.fields)).toEqual([field]);
    };
    await wrong({ name: "  " }, "name");
    await wrong({ name: "x".repeat(81) }, "name");
    await wrong({ show: "line" }, "show");
    await wrong({ query: { ...query, groupBy: [] } }, "show");
    await wrong(
      { query: { ...query, range: { last: 0.5e4, unit: "year" } } },
      "range.last",
    );
    await wrong(
      { query: { ...query, filters: "categories=nonsense" } },
      "categories",
    );
    expect((await call("GET", "/views?cursor=x")).status).toBe(400);
  } finally {
    close();
  }
});

test("a view whose category is gone still opens and names it", async () => {
  const { call, close, db } = client();
  try {
    const [food] = db
      .prepare("SELECT id FROM categories WHERE name='Food'")
      .pluck()
      .all();
    const { body } = await call("POST", "/views", {
      name: "Food",
      show: "figure",
      query: {
        measure: "spending",
        range: { last: 3, unit: "month" },
        filters: `categories=${food}`,
      },
    });
    expect(body.view.missing).toEqual([]);
    edit(db, { actor: "user" }, [
      {
        entity: "categories",
        rowId: food as string,
        field: "deleted_at",
        value: "2026-03-10",
      },
    ]);
    const view = (await call("GET", `/views/${body.view.id}`)).body;
    expect(view.missing).toEqual([
      { kind: "category", id: food, name: "Food" },
    ]);
    const answer = await call("POST", "/analytics", {
      kind: "query",
      ...view.query,
    });
    expect(answer.status).toBe(200);
  } finally {
    close();
  }
});

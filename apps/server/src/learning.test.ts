import { expect, test } from "vitest";
import { createLearning } from "./learning.ts";
import { headers, withApp } from "./test-app.ts";

const patch = (on: unknown) => ({
  method: "PATCH",
  headers: headers({
    "content-type": "application/json",
    origin: "http://localhost",
  }),
  body: JSON.stringify({ on }),
});

test("turned on in Settings, it learns by itself and says how much it knows", async () => {
  let learning: ReturnType<typeof createLearning> | undefined;
  const logs: string[] = [];
  const { app, db } = withApp({
    // The service needs the database the app opens.
    learning: {
      read: () => learning!.read(),
      set: (on) => learning!.set(on),
      check: () => learning!.check(),
      start() {},
      stop: () => learning!.stop(),
    },
    seed(db) {
      learning = createLearning({ db, log: (line) => logs.push(line) });
      const account = db
        .prepare("INSERT INTO accounts(kind) VALUES('checking') RETURNING id")
        .pluck()
        .get();
      const category = db
        .prepare(
          `SELECT c.id FROM categories c JOIN category_groups g ON g.id=c.group_id
 WHERE g.type='regular' LIMIT 1`,
        )
        .pluck()
        .get();
      const add = db.prepare(
        `INSERT INTO transactions(account_id,date,amount_cents,merchant,type,category_id,category_source)
 VALUES(?,'2026-03-01',-500,'Trattoria','regular',?,?)`,
      );
      add.run(account, category, "user");
      add.run(account, null, "none");
    },
  });
  try {
    const read = async () =>
      (
        await app.request("/api/v1/learning", { headers: headers() })
      ).json() as Promise<Record<string, unknown>>;
    expect(await read()).toMatchObject({ available: true, on: false });
    expect((await app.request("/api/v1/learning", patch("yes"))).status).toBe(
      400,
    );
    expect((await app.request("/api/v1/learning", patch(true))).status).toBe(
      200,
    );
    await learning!.check();
    expect(logs).toEqual([]);
    expect(await read()).toMatchObject({
      on: true,
      categoryLabels: 1,
      unconfirmed: 1,
    });
    const review = (await (
      await app.request("/api/v1/review", { headers: headers() })
    ).json()) as { items: { guess: unknown; categoryId: string }[] };
    expect(review.items).toHaveLength(1);
    expect(review.items[0]!.guess).toMatchObject({ type: "regular" });
    expect(review.items[0]!.categoryId).toBe(
      db
        .prepare(
          "SELECT category_id FROM transactions WHERE category_source='user'",
        )
        .pluck()
        .get(),
    );
  } finally {
    await learning!.stop();
  }
});

test("demo data has nothing to learn from", async () => {
  const { app } = withApp();
  const seen = await app.request("/api/v1/learning", { headers: headers() });
  expect(await seen.json()).toMatchObject({ available: false, on: false });
  expect((await app.request("/api/v1/learning", patch(true))).status).toBe(503);
});

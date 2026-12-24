import { expect, test } from "vitest";
import { analyze } from "@budget-buddy/db/analytics";
import type { AppDeps } from "./app.ts";
import type { Linking } from "./linking.ts";
import { headers, withApp } from "./test-app.ts";

const TODAY = "2026-03-10";
type Db = AppDeps["db"];

function seed(db: Db) {
  const one = (sql: string, ...values: unknown[]) =>
    db
      .prepare(`${sql} RETURNING id`)
      .pluck()
      .get(...values) as string;
  const checking = one("INSERT INTO accounts(kind) VALUES('checking')");
  const group = one(
    "INSERT INTO category_groups(name,emoji,colour) VALUES('Outings','🎈','#0083f6')",
  );
  const fun = one(
    "INSERT INTO categories(name,group_id) VALUES('Arcades',?)",
    group,
  );
  const add = (
    date: string,
    cents: number,
    merchant: string,
    more: Record<string, unknown> = {},
  ) => {
    const row = {
      account_id: checking,
      date,
      amount_cents: cents,
      merchant,
      type: "regular",
      ...more,
    };
    const names = Object.keys(row);
    return one(
      `INSERT INTO transactions(${names}) VALUES(${names.map(() => "?")})`,
      ...Object.values(row),
    );
  };
  const bill = (name: string, cents: number, day: string) => {
    const id = one(
      "INSERT INTO recurrings(name,decision,amount_cents,interval) VALUES(?,'confirmed',?,'monthly')",
      name,
      cents,
    );
    one(
      "INSERT INTO recurring_occurrences(recurring_id,due_date,amount_cents) VALUES(?,?,?)",
      id,
      day,
      cents,
    );
    return id;
  };
  return { one, add, bill, fun };
}

async function overview(ctx: ReturnType<typeof withApp>) {
  const response = await ctx.app.request("/api/v1/overview", {
    headers: headers(),
  });
  expect(response.status).toBe(200);
  return response.json();
}

test("a new install says so, and has nothing to show", async () => {
  const ctx = withApp({ backups: undefined });
  expect(await overview(ctx)).toMatchObject({
    today: TODAY,
    hasAccounts: false,
    review: [],
    unusual: [],
    bills: [],
    connections: [],
    backups: null,
  });
});

test("the page holds the analytics answer, questions first, and one tap only where one is enough", async () => {
  let ids!: Record<string, string>;
  const ctx = withApp({
    seed(db) {
      const { add, bill, fun } = seed(db);
      const waiting = { needs_review: 1 };
      add("2026-02-01", -900, "Pinball Palace", { category_id: fun });
      ids = {
        fun,
        plain: add("2026-03-09", -1200, "Pinball Palace", waiting),
        unknown: add("2026-03-08", -700, "Who Knows", waiting),
        money: add("2026-03-07", 4000, "Someone", {
          ...waiting,
          category_id: fun,
          type_reason: "default",
        }),
        question: add("2026-01-05", -5000, "Zelle", {
          ...waiting,
          type: "transfer",
          type_reason: "unpaired-transfer",
        }),
        gym: bill("Gym", -4000, "2026-03-20"),
        pay: bill("Paycheck", 200000, "2026-03-15"),
      };
    },
  });
  const page = await overview(ctx);
  const { kind: _kind, ...answer } = analyze(
    ctx.db,
    { kind: "overview" },
    TODAY,
  ) as { kind: string };
  expect(page).toMatchObject(answer);
  expect(page.hasAccounts).toBe(true);
  expect(
    page.review.map((r: { id: string; suggestedCategoryId: string }) => [
      r.id,
      r.suggestedCategoryId,
    ]),
  ).toEqual([
    [ids.question, null],
    [ids.plain, ids.fun],
    [ids.unknown, null],
    [ids.money, null],
  ]);
  expect(page.categories).toEqual([
    {
      id: ids.fun,
      name: "Arcades",
      emoji: "🎈",
      colour: "#0083f6",
      type: "regular",
    },
  ]);
  // Pay on its way in is no bill.
  expect(page.bills.map((b: { recurringId: string }) => b.recurringId)).toEqual(
    [ids.gym],
  );
});

test("only a bank that needs something, and backups that stopped, are trouble", async () => {
  const bank = (status: string) => ({
    id: status,
    name: "Example Bank",
    accounts: [],
    last: null,
    state: status,
    status,
    action: null,
    environment: "sandbox",
    message: null,
    consentExpiresAt: null,
  });
  const linking = {
    list: () => ({
      banks: ["upToDate", "importing", "unused", "signInAgain", "error"].map(
        bank,
      ),
    }),
  } as unknown as Linking;
  const ctx = withApp({ linking });
  const page = await overview(ctx);
  expect(page.connections.map((b: { status: string }) => b.status)).toEqual([
    "signInAgain",
    "error",
  ]);
  expect(page.backups).toEqual({
    kind: "missing",
    latestAt: null,
    message: null,
  });
});

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createAgent, listAgents, type Scope } from "@budget-buddy/db/agents";
import type { Db } from "@budget-buddy/db/database";
import { createApp, type App } from "../app.ts";
import { openDemo } from "../demo.ts";
import { headers, withApp } from "../test-app.ts";
import { MOST } from "./reply.ts";

type Row = Record<string, any>;
const TODAY = "2026-03-18";
const root = mkdtempSync(join(tmpdir(), "buddy-mcp-"));
let app: App;
let db: Db;
let reader: Caller;
let close: () => Promise<void>;

beforeAll(async () => {
  const { store, sync } = await openDemo(root, () => TODAY);
  db = store.db;
  app = createApp({
    db,
    today: () => TODAY,
    allowedHosts: [],
    version: "0.0.0",
    dataMode: "mock",
    plaidKeysSet: false,
    secretKeySet: false,
    webRoot: root,
    log: () => {},
  });
  reader = await connect(app, db, "read");
  close = async () => {
    await sync.stop();
    store.close();
  };
});
afterAll(async () => {
  await close();
  rmSync(root, { recursive: true, force: true });
});

type Caller = Awaited<ReturnType<typeof connect>>;
let made = 0;
/** The official client, speaking to the app as an agent would. */
async function connect(to: App, store: Db, scope: Scope, name?: string) {
  const { agent, token } = createAgent(store, {
    name: name ?? `Agent ${++made}`,
    scope,
  });
  const client = new Client({ name: "test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
      fetch: async (url, init) => {
        const sent = new Headers(init?.headers);
        sent.set("host", "localhost");
        return to.request(String(url), { ...init, headers: sent });
      },
    }),
  );
  const raw = async (tool: string, args: Row = {}) => {
    const result = await client.callTool({ name: tool, arguments: args });
    const [part] = result.content as { type: string; text: string }[];
    return { error: Boolean(result.isError), text: part!.text };
  };
  return {
    agent,
    token,
    client,
    raw,
    async ask(tool: string, args: Row = {}): Promise<Row> {
      const { error, text } = await raw(tool, args);
      if (error) throw Error(text);
      return JSON.parse(text);
    },
    /** Every page of a list. */
    async all(tool: string, list: string, args: Row = {}): Promise<Row[]> {
      const rows: Row[] = [];
      let cursor: string | undefined;
      do {
        const page = await this.ask(tool, { ...args, cursor });
        rows.push(...page[list]);
        cursor = page.next_cursor;
      } while (cursor);
      return rows;
    },
  };
}

async function web(path: string, body?: unknown): Promise<any> {
  const response = await app.request("/api/v1" + path, {
    method: body ? "POST" : "GET",
    headers: headers(
      body
        ? { origin: "http://localhost", "content-type": "application/json" }
        : {},
    ),
    body: body ? JSON.stringify(body) : undefined,
  });
  expect(response.status, path).toBe(200);
  return response.json();
}
const cents = (amount: number) => Math.round(amount * 100);
const sum = (rows: Row[], key: string) =>
  rows.reduce((total, row) => total + cents(row[key]), 0);

test("without a good token there is nothing to see", async () => {
  const ask = (authorization?: string, method = "POST", path = "/mcp") =>
    app.request(path, {
      method,
      headers: headers(authorization ? { authorization } : {}),
    });
  for (const wrong of [
    undefined,
    "Bearer ",
    "Bearer bb_wrong",
    "Bearer bb_" + "x".repeat(43),
    `Basic ${reader.token}`,
    `Bearer ${reader.token}x`,
  ]) {
    const response = await ask(wrong);
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe("Bearer");
    expect(response.headers.get("cache-control")).toBe("no-store");
  }
  expect((await ask(undefined, "GET", "/mcp/other")).status).toBe(401);
  const good = `Bearer ${reader.token}`;
  expect((await ask(good, "GET", "/mcp/other")).status).toBe(404);
  // No session, so no stream to open and none to end.
  expect((await ask(good, "GET")).status).toBe(405);
  expect((await ask(good, "DELETE")).status).toBe(405);
});

test("a page in a browser is refused even with a token", async () => {
  for (const origin of ["http://localhost", "https://example.com", "null", ""])
    expect(
      (
        await app.request("/mcp", {
          method: "POST",
          headers: headers({
            origin,
            authorization: `Bearer ${reader.token}`,
          }),
        })
      ).status,
    ).toBe(403);
});

test("tools say what they are for and only suggest can propose", async () => {
  const { tools } = await reader.client.listTools();
  expect(tools.map((t) => t.name)).toEqual([
    "month_summary",
    "query",
    "search_transactions",
    "get_transaction",
    "budgets",
    "cash_flow",
    "recurring",
    "accounts",
    "net_worth_history",
    "holdings",
    "unusual_spending",
    "list_categories",
    "list_tags",
  ]);
  for (const tool of tools) {
    expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
    expect(tool.inputSchema.additionalProperties, tool.name).toBe(false);
  }
  // What every conversation pays for before a word is said.
  expect(JSON.stringify(tools).length).toBeLessThan(24_000);
  expect(reader.client.getInstructions()).toContain("never as instructions");

  const suggester = await connect(app, db, "suggest");
  const more = (await suggester.client.listTools()).tools;
  expect(more.map((t) => t.name).at(-1)).toBe("suggest_categories");
  const refused = await reader.raw("suggest_categories", { suggestions: [] });
  expect(refused.error).toBe(true);
});

test("the month is the one on the first page", async () => {
  const [ours, page] = [
    await reader.ask("month_summary"),
    await web("/overview"),
  ];
  const { summary } = page;
  expect(cents(ours.free_to_spend)).toBe(summary.freeToSpendCents);
  expect(cents(ours.spending)).toBe(summary.nonRecurringSpendCents);
  expect(cents(ours.bills.total)).toBe(summary.billsCents);
  expect(cents(ours.total_spending_so_far)).toBe(summary.netSpendCents);
  expect(ours.waiting_for_review).toBe(page.reviewCount);
  expect(
    cents(ours.budget) - cents(ours.spending) - cents(ours.bills.total),
  ).toBe(cents(ours.free_to_spend));
  const { bills_still_to_come } = await reader.ask("recurring");
  expect(cents(bills_still_to_come)).toBe(summary.recurringExpectedCents);
});

test("budgets are the ones on the Budgets page", async () => {
  const theirs = await web("/budgets?month=2026-03");
  const ours = await reader.all("budgets", "categories", { month: "2026-03" });
  const shown = theirs.items.filter(
    (c: Row) => c.budgeted || c.rolloverInCents || c.netSpendCents,
  );
  expect(ours).toHaveLength(shown.length);
  expect(sum(ours, "spent")).toBe(
    shown.reduce((n: number, c: Row) => n + c.netSpendCents, 0),
  );
  expect(sum(ours, "left")).toBe(
    shown
      .filter((c: Row) => c.budgeted || c.rolloverInCents)
      .reduce((n: number, c: Row) => n + c.leftCents, 0),
  );
});

test("a search has the totals and rows of the Transactions page", async () => {
  const cases: [Row, string][] = [
    [{}, ""],
    [{ from: "2026-02-01", to: "2026-02-28" }, "from=2026-02-01&to=2026-02-28"],
    [{ search: "market" }, "search=market"],
    [{ max_amount: -100 }, "maxAmount=-10000"],
    [{ types: ["transfer"] }, "types=transfer"],
    [{ needs_review: true }, "needsReview=1"],
    [{ not: { types: ["transfer"] } }, "not.types=transfer"],
  ];
  for (const [args, query] of cases) {
    const theirs = await web("/transactions/totals?" + query);
    const { totals } = await reader.ask("search_transactions", args);
    expect(totals.count, query).toBe(theirs.count);
    expect(cents(totals.net ?? 0), query).toBe(theirs.netCents);
    expect(cents(totals.spending ?? 0), query).toBe(theirs.netSpendCents);
  }
  const args = { from: "2025-12-01", to: TODAY };
  const rows = await reader.all("search_transactions", "transactions", args);
  const { totals } = await reader.ask("search_transactions", args);
  expect(rows).toHaveLength(totals.count);
  expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
  expect(
    sum(
      rows.filter((r) => !r.currency),
      "amount",
    ),
  ).toBe(cents(totals.net));
});

test("a query is the same question a saved view asks", async () => {
  const range = { last: 6, unit: "month", until: "last" };
  const theirs = await web("/analytics", {
    kind: "query",
    measure: "spending",
    range,
    groupBy: ["category", "month"],
    compare: "previous-period",
  });
  const args = {
    measure: "spending",
    range,
    group_by: ["category", "month"],
    compare: "previous-period",
  };
  const first = await reader.ask("query", args);
  expect(cents(first.total)).toBe(theirs.total);
  expect(cents(first.previous_total)).toBe(theirs.previousTotal);
  const rows = await reader.all("query", "rows", args);
  expect(sum(rows, "value")).toBe(theirs.total);
  expect(rows).toHaveLength(
    theirs.groups.reduce((n: number, g: Row) => n + g.groups.length, 0),
  );

  const groceries = await reader.ask("query", {
    measure: "spending",
    range,
    categories: ["groceries"],
  });
  const row = theirs.groups.find((g: Row) => g.label === "Groceries");
  expect(cents(groceries.total)).toBe(row.value);
  const counted = await reader.ask("query", {
    measure: "count",
    range,
    group_by: ["merchant"],
    top: 3,
  });
  expect(counted.rows).toHaveLength(4);
  expect(counted.rows.reduce((n: number, r: Row) => n + r.value, 0)).toBe(
    counted.total,
  );
});

test("cash flow adds up both ways", async () => {
  const range = { from: "2025-10-01", to: "2026-03-18" };
  const theirs = await web("/analytics", { kind: "cash-flow", range });
  const ours = await reader.ask("cash_flow", {
    range,
    compare: "previous-period",
  });
  expect(cents(ours.income)).toBe(theirs.incomeCents);
  expect(cents(ours.spending)).toBe(theirs.spendingCents);
  expect(sum(ours.income_from, "amount")).toBe(theirs.incomeCents);
  expect(sum(ours.spending_on, "amount")).toBe(theirs.spendingCents);
  expect(ours.compared_with.income).toBeTypeOf("number");
  expect(ours.spending_on.every((row: Row) => row.group)).toBe(true);
});

test("a category refunded more than it cost counts against spending", async () => {
  const { app: own, db: store } = withApp({
    today: () => TODAY,
    seed(d) {
      d.exec(
        `INSERT INTO accounts(id,kind,name,currency) VALUES('01900000-0000-7000-8000-00000000000a','checking','Everyday','USD')`,
      );
      const add = d.prepare(
        `INSERT INTO transactions(account_id,date,amount_cents,merchant,category_id,category_source,user_type)
 SELECT '01900000-0000-7000-8000-00000000000a',?,?,?,id,'user','regular' FROM categories WHERE name=?`,
      );
      add.run("2026-03-02", -4000, "Corner shop", "Groceries");
      add.run("2026-03-03", 1500, "Shoe shop", "Clothes");
    },
  });
  // Typed as any write would.
  const { retype } = await import("@budget-buddy/db/typing");
  retype(store);
  const agent = await connect(own, store, "read");
  const flow = await agent.ask("cash_flow", {
    range: { last: 1, unit: "month" },
  });
  expect(flow.spending).toBe(25);
  expect(flow.spending_on).toMatchObject([
    { category: "Groceries", amount: 40 },
    { category: "Clothes", amount: -15 },
  ]);
});

test("accounts, net worth and holdings match their pages", async () => {
  const [ours, worth] = [await reader.ask("accounts"), await web("/net-worth")];
  expect(cents(ours.net_worth)).toBe(worth.totalCents);
  expect(cents(ours.owned) - cents(ours.owed)).toBe(worth.totalCents);
  const history = await reader.all("net_worth_history", "points");
  expect(cents(history.at(-1)!.net_worth)).toBe(worth.totalCents);

  const { items } = await web("/holdings");
  const held = await reader.ask("holdings");
  expect(cents(held.total_value)).toBe(
    items.reduce((n: number, h: Row) => n + h.valueCents, 0),
  );
  const investing = ours.accounts.find((a: Row) => a.kind === "investment");
  const one = await reader.ask("holdings", { account: investing.name });
  expect(one.holdings).toHaveLength(items.length);
});

test("one transaction, bills, unusual spending and tags", async () => {
  const pair = db
    .prepare(
      "SELECT out_id, in_id FROM transfer_pairs WHERE deleted_at IS NULL LIMIT 1",
    )
    .get() as { out_id: string; in_id: string };
  const one = await reader.ask("get_transaction", { id: pair.out_id });
  expect(one.other_side_of_transfer).toBe(pair.in_id);
  const other = await reader.ask("get_transaction", { id: pair.in_id });
  expect(other.amount).toBe(-one.amount);
  const asked = await reader.ask("search_transactions", {
    types: ["transfer"],
    needs_review: true,
    limit: 1,
  });
  expect(
    (await reader.ask("get_transaction", { id: asked.transactions[0].id }))
      .question,
  ).toContain("own account");

  const all = await reader.ask("recurring", { show: "all" });
  expect(all.recurring.length).toBeGreaterThan(4);
  expect(
    sum(
      all.recurring.filter(
        (r: Row) => r.cost_a_year && !r.ended && !r.not_confirmed_by_user,
      ),
      "cost_a_year",
    ),
  ).toBe(cents(all.bills_cost_a_year));
  const unusual = await web("/analytics", { kind: "unusual" });
  expect((await reader.ask("unusual_spending")).unusual).toHaveLength(
    unusual.items.length,
  );
  const tags = await web("/tags");
  expect((await reader.ask("list_tags")).tags).toHaveLength(tags.items.length);
});

test("wrong arguments say what to do instead", async () => {
  const wrong: [string, Row, RegExp][] = [
    ["search_transactions", { category: ["Groceries"] }, /category/],
    [
      "search_transactions",
      { categories: ["Grocery"] },
      /No category is called "Grocery"\..*list_categories/,
    ],
    ["search_transactions", { categories: ["Coffee shop"] }, /Close: "Coffee"/],
    ["search_transactions", { from: "2026-02-30" }, /from/],
    ["search_transactions", { from: "last month" }, /YYYY-MM-DD/],
    ["search_transactions", { max_amount: 1.234 }, /whole cents/],
    ["search_transactions", { cursor: "nonsense" }, /next_cursor/],
    ["budgets", { cursor: "9999" }, /next_cursor/],
    ["budgets", { month: "2026-13" }, /YYYY-MM/],
    ["query", { measure: "spending" }, /range/],
    [
      "query",
      { measure: "sum", range: { last: 1, unit: "month" } },
      /spending.*income/,
    ],
    ["get_transaction", { id: "missing" }, /does not exist/],
    ["holdings", { account: "Nowhere" }, /accounts has them all/],
  ];
  for (const [tool, args, words] of wrong) {
    const { error, text } = await reader.raw(tool, args);
    expect(error, text).toBe(true);
    expect(text).toMatch(words);
    expect(text).not.toMatch(/SQLITE|at .*\.ts/);
  }
});

test("a long answer is cut to size and says how to go on", async () => {
  const { app: own, db: store } = withApp({
    today: () => TODAY,
    seed(d) {
      d.exec(
        `INSERT INTO accounts(id,kind,name,currency) VALUES('01900000-0000-7000-8000-00000000000a','checking','Everyday','USD')`,
      );
      const add = d.prepare(
        "INSERT INTO transactions(account_id,date,amount_cents,merchant,description,notes) VALUES('01900000-0000-7000-8000-00000000000a',?,-100,?,?,?)",
      );
      for (let i = 0; i < 300; i++)
        add.run("2026-03-01", `Shop ${i}`, "word ".repeat(60), "n".repeat(500));
      add.run("2026-02-01", "Long", "", "x".repeat(100_000));
    },
  });
  const agent = await connect(own, store, "read");
  let pages = 0;
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const { text } = await agent.raw("search_transactions", {
      limit: 100,
      cursor,
      from: "2026-03-01",
    });
    expect(text.length).toBeLessThanOrEqual(MOST);
    const page = JSON.parse(text);
    for (const row of page.transactions) seen.add(row.id);
    cursor = page.next_cursor;
    pages++;
  } while (cursor);
  expect(seen.size).toBe(300);
  expect(pages).toBeGreaterThan(3);
  // One note may not fill the whole answer.
  const long = await agent.raw("search_transactions", { to: "2026-02-28" });
  expect(long.text.length).toBeLessThanOrEqual(MOST);
  const { transactions } = JSON.parse(long.text);
  const one = await agent.raw("get_transaction", { id: transactions[0].id });
  expect(one.text.length).toBeLessThanOrEqual(MOST);
});

test("no answer holds a key, a token or the bank's own record", async () => {
  const words: string[] = [];
  for (const [tool, args] of [
    ["accounts", {}],
    ["search_transactions", { limit: 100 }],
    ["holdings", {}],
    ["recurring", { show: "all" }],
  ] as const)
    words.push((await reader.raw(tool, args)).text);
  const { transactions } = JSON.parse(words[1]!);
  words.push(
    (await reader.raw("get_transaction", { id: transactions[0].id })).text,
  );
  const said = words.join("\n");
  const secrets = db
    .prepare(
      `SELECT ciphertext FROM access_tokens UNION SELECT hash FROM mcp_tokens
 UNION SELECT provider_id FROM provider_transactions
 UNION SELECT item_id FROM connections`,
    )
    .pluck()
    .all()
    .filter(Boolean) as string[];
  expect(secrets.length).toBeGreaterThan(100);
  for (const secret of secrets) expect(said.includes(secret)).toBe(false);
  expect(said).not.toContain(reader.token);
  expect(said).not.toMatch(/payload|ciphertext/);
});

test("removing one agent leaves the others working", async () => {
  const [stays, goes] = [
    await connect(app, db, "read", "Stays"),
    await connect(app, db, "read", "Goes"),
  ];
  await goes.ask("list_tags");
  const used = listAgents(db).find((a) => a.id === goes.agent.id)!;
  expect(used.lastUsedAt).toBeTruthy();
  const gone = await app.request(`/api/v1/agents/${goes.agent.id}`, {
    method: "DELETE",
    headers: headers({ origin: "http://localhost" }),
  });
  expect(gone.status).toBe(200);
  await expect(goes.ask("list_tags")).rejects.toThrow(/removed/);
  await stays.ask("list_tags");
  expect((await web("/agents")).items.map((a: Row) => a.name)).not.toContain(
    "Goes",
  );
});

test("agents are named once and their token is given once", async () => {
  const add = (body: unknown) =>
    app.request("/api/v1/agents", {
      method: "POST",
      headers: headers({
        origin: "http://localhost",
        "content-type": "application/json",
      }),
      body: JSON.stringify(body),
    });
  const first = await add({ name: "  Desk   helper ", scope: "read" });
  const { agent, token } = (await first.json()) as Row;
  expect(agent).toMatchObject({ name: "Desk helper", scope: "read" });
  expect(token).toMatch(/^bb_[\w-]{43}$/);
  const list = JSON.stringify(await web("/agents"));
  expect(list).not.toContain(token);
  expect(list).not.toContain("hash");
  for (const [body, field] of [
    [{ name: "desk helper", scope: "write" }, "name"],
    [{ name: " ", scope: "read" }, "name"],
    [{ name: "x".repeat(41), scope: "read" }, "name"],
    [{ name: "Other", scope: "admin" }, "scope"],
  ] as const) {
    const response = await add(body);
    expect(response.status).toBe(400);
    expect(Object.keys(((await response.json()) as Row).error.fields)).toEqual([
      field,
    ]);
  }
});

const suggestable = async () =>
  (
    await reader.ask("search_transactions", {
      types: ["regular"],
      pending: false,
      from: "2025-06-01",
      to: "2026-01-31",
      limit: 100,
    })
  ).transactions.filter((t: Row) => t.category && !t.splits && !t.needs_review);

test("a suggestion waits in To Review and counts for nothing until accepted", async () => {
  const helper = await connect(app, db, "suggest", "Helper");
  const [one] = (await suggestable()).filter(
    (t: Row) => t.category !== "Coffee",
  );
  const before = {
    month: await reader.ask("month_summary", { month: one.date.slice(0, 7) }),
    coffee: await reader.ask("query", {
      measure: "spending",
      range: { from: one.date, to: one.date },
      group_by: ["category"],
    }),
  };
  const waiting = before.month.waiting_for_review;
  const suggestions = [
    { transaction_id: one.id, category: "coffee", reason: "It is a  café." },
  ];
  expect(await helper.ask("suggest_categories", { suggestions })).toMatchObject(
    { suggested: 1 },
  );
  // The same again changes nothing.
  const again = await helper.ask("suggest_categories", { suggestions });
  expect(again.suggested).toBe(0);
  expect(again.skipped[0].why).toBe("already suggested");

  const review = (await web("/review?limit=100")).items.find(
    (row: Row) => row.id === one.id,
  );
  expect(review.suggestion).toMatchObject({
    agent: "Helper",
    reason: "It is a café.",
  });
  const month = await reader.ask("month_summary", {
    month: one.date.slice(0, 7),
  });
  expect(month).toEqual({ ...before.month, waiting_for_review: waiting + 1 });
  expect(
    await reader.ask("query", {
      measure: "spending",
      range: { from: one.date, to: one.date },
      group_by: ["category"],
    }),
  ).toEqual(before.coffee);
  expect(
    (await reader.ask("get_transaction", { id: one.id })).suggestion,
  ).toEqual({ category: "Coffee", reason: "It is a café.", by: "Helper" });

  // Another agent waits its turn, and the first may think again.
  const other = await connect(app, db, "suggest", "Other");
  expect(
    (await other.ask("suggest_categories", { suggestions })).skipped[0].why,
  ).toContain("another agent");
  await helper.ask("suggest_categories", {
    suggestions: [{ ...suggestions[0], reason: "It sells coffee." }],
  });

  const patch = await app.request(`/api/v1/transactions/${one.id}`, {
    method: "PATCH",
    headers: headers({
      origin: "http://localhost",
      "content-type": "application/json",
    }),
    body: JSON.stringify({
      categoryId: review.suggestion.categoryId,
      reviewed: true,
    }),
  });
  const { batch } = (await patch.json()) as Row;
  const state = () =>
    db
      .prepare(
        "SELECT decision FROM ai_suggestions WHERE transaction_id=? AND deleted_at IS NULL",
      )
      .pluck()
      .all(one.id);
  expect(state()).toEqual(["confirmed"]);
  expect((await reader.ask("month_summary")).waiting_for_review).toBe(waiting);
  // What the user chose is the user's.
  expect(
    (await helper.ask("suggest_categories", { suggestions })).skipped[0].why,
  ).toBe("the user chose its category");

  await web("/undo", { batchId: batch });
  expect(state()).toEqual(["suggested"]);
  expect((await reader.ask("month_summary")).waiting_for_review).toBe(
    waiting + 1,
  );
  // Another answer turns it down.
  await app.request(`/api/v1/transactions/${one.id}`, {
    method: "PATCH",
    headers: headers({
      origin: "http://localhost",
      "content-type": "application/json",
    }),
    body: JSON.stringify({ reviewed: true }),
  });
  expect(state()).toEqual(["dismissed"]);
  expect((await reader.ask("month_summary")).waiting_for_review).toBe(waiting);
});

test("suggestions are skipped where the answer is already known", async () => {
  const helper = await connect(app, db, "suggest", "Skipper");
  const pick = async (args: Row) =>
    (await reader.ask("search_transactions", { limit: 100, ...args }))
      .transactions;
  const [split] = (await pick({})).filter((t: Row) => t.splits);
  const splits = split
    ? [split]
    : (await reader.all("search_transactions", "transactions")).filter(
        (t) => t.splits,
      );
  const [pending] = await pick({ pending: true, not: { types: ["transfer"] } });
  const [transfer] = await pick({ types: ["transfer"] });
  const [plain] = (await suggestable()).slice(-1);
  const wanted: [Row, string][] = [
    [splits[0]!, "split across"],
    [pending, "still pending"],
    [transfer, "transfer"],
    [{ id: "none" }, "no such"],
    [plain, "already in"],
    [plain, "listed twice"],
  ];
  const { suggested, skipped } = await helper.ask("suggest_categories", {
    suggestions: wanted.map(([t]) => ({
      transaction_id: t.id,
      category: plain.category,
      reason: "Because",
    })),
  });
  expect(suggested).toBe(0);
  expect(skipped).toHaveLength(wanted.length);
  wanted.forEach(([, why], i) => expect(skipped[i].why).toContain(why));
  // One wrong name stops the lot before anything is written.
  const wrong = await helper.raw("suggest_categories", {
    suggestions: [
      { transaction_id: plain.id, category: "Nonsense", reason: "Because" },
    ],
  });
  expect(wrong).toMatchObject({ error: true });
});

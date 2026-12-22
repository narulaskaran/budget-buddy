import { randomUUIDv7 } from "node:crypto";
import {
  CSV_COLUMNS,
  JSON_VERSION,
  PARTS,
  exportStream,
} from "@budget-buddy/db/exports";
import type { Db } from "@budget-buddy/db/database";
import { retype } from "@budget-buddy/db/typing";
import { expect, test } from "vitest";
import { headers, withApp } from "./test-app.ts";

/** Reads what the export wrote, the way a spreadsheet would. */
function readCsv(text: string) {
  expect(text.startsWith("\uFEFF")).toBe(true);
  const rows: string[][] = [[]];
  let field = "";
  let quoted = false;
  for (let i = 1; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') field += text[i++];
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "," || c === "\r") {
      rows.at(-1)!.push(field);
      field = "";
      if (c === "\r") {
        expect(text[++i]).toBe("\n");
        rows.push([]);
      }
    } else field += c;
  }
  expect(rows.pop()).toEqual([]);
  const [names, ...lines] = rows;
  expect(names).toEqual(CSV_COLUMNS);
  return lines.map((line) => {
    expect(line).toHaveLength(names!.length);
    return Object.fromEntries(line.map((value, i) => [names![i]!, value]));
  });
}
const cents = (amount: string) => {
  expect(amount).toMatch(/^-?\d+\.\d\d$/);
  return Number(amount.replace(".", ""));
};

const insert = (db: Db, table: string, row: Record<string, unknown>) => {
  const id = randomUUIDv7();
  const all = { id, ...row };
  const keys = Object.keys(all);
  db.prepare(
    `INSERT INTO ${table}(${keys.join(",")}) VALUES(${keys.map(() => "?").join(",")})`,
  ).run(...Object.values(all));
  return id;
};

function household(db: Db) {
  const account = insert(db, "accounts", {
    kind: "checking",
    name: "Everyday",
    user_name: "=Ours, both",
  });
  const euros = insert(db, "accounts", {
    kind: "checking",
    name: "Euros",
    currency: "EUR",
  });
  const [food, home] = db
    .prepare("SELECT id FROM categories ORDER BY id LIMIT 2")
    .pluck()
    .all() as [string, string];
  const spend = (row: Record<string, unknown>) =>
    insert(db, "transactions", {
      account_id: account,
      merchant: "Shop",
      ...row,
    });
  spend({ date: "2026-01-05", amount_cents: -1050, category_id: food });
  const spread = spend({
    date: "2025-12-31",
    amount_cents: -10000,
    category_id: home,
    spread_months: 3,
  });
  const split = spend({
    date: "2026-02-01",
    amount_cents: -3000,
    merchant: "+Café “Zoë”",
    notes: '@home, "both"\nof us',
  });
  for (const [category, amount] of [
    [food, -1000],
    [home, -2000],
  ])
    insert(db, "transaction_splits", {
      transaction_id: split,
      category_id: category,
      amount_cents: amount,
    });
  const tag = insert(db, "tags", { name: "-trip" });
  const gone = insert(db, "tags", { name: "Not this" });
  insert(db, "transaction_tags", { transaction_id: split, tag_id: tag });
  insert(db, "transaction_tags", {
    transaction_id: split,
    tag_id: gone,
    tag_source: "removed",
  });
  spend({ date: "2026-01-06", amount_cents: 500_00, merchant: "Pay" });
  spend({ account_id: euros, date: "2026-01-07", amount_cents: -999 });
  spend({
    date: "2026-01-08",
    amount_cents: -1,
    deleted_at: "2026-01-09T00:00:00Z",
  });
  retype(db);
  return { account, food, spread, split };
}

test("CSV has a row for each ledger line and sums to the screen's total", async () => {
  let made!: ReturnType<typeof household>;
  const { app } = withApp({ seed: (db) => (made = household(db)) });
  const read = async (query: string) => {
    const response = await app.request(
      `/api/v1/exports/transactions.csv${query}`,
      { headers: headers() },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "text/csv; charset=utf-8",
    );
    const bytes = await response.arrayBuffer();
    // `text()` would drop the mark at the start.
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
    return {
      rows: readCsv(text),
      name: response.headers.get("content-disposition"),
    };
  };
  const all = await read("");
  expect(all.name).toBe(
    'attachment; filename="budget-buddy-transactions_2025-12-31_to_2026-02-01_saved-2026-03-10.csv"',
  );
  expect(all.rows).toHaveLength(8);
  expect(
    all.rows.filter((r) => r.transaction_id === made.spread),
  ).toMatchObject([
    { date: "2025-12-31", budget_date: "2025-12-31", amount: "-33.34" },
    { date: "2025-12-31", budget_date: "2026-01-01", amount: "-33.33" },
    { date: "2025-12-31", budget_date: "2026-02-01", amount: "-33.33" },
  ]);
  const parts = all.rows.filter((r) => r.transaction_id === made.split);
  expect(new Set(parts.map((r) => r.split_id)).size).toBe(2);
  expect(parts[0]).toMatchObject({
    amount: expect.stringMatching(/^-[12]0\.00$/),
    // Nothing here can be taken for a formula.
    merchant: "'+Café “Zoë”",
    account: "'=Ours, both",
    tags: "'-trip",
    notes: '\'@home, "both"\nof us',
    counts_as_spending: "yes",
    currency: "USD",
  });

  for (const query of [
    "",
    `?categories=${made.food}`,
    "?from=2026-01-01&to=2026-01-31&date=budget",
    "?minAmount=-2000&maxAmount=0",
    `?not.categories=${made.food}`,
    "?types=income",
    "?search=caf%C3%A9",
    "?from=2030-01-01",
  ]) {
    const { rows } = await read(query);
    const totals = await (
      await app.request(`/api/v1/transactions/totals${query}`, {
        headers: headers(),
      })
    ).json();
    const home = rows.filter((r) => r.currency === "USD");
    expect(
      home.reduce((sum, r) => sum + cents(r.amount!), 0),
      query,
    ).toBe(totals.netCents);
    expect(
      0 -
        home
          .filter((r) => r.counts_as_spending === "yes")
          .reduce((sum, r) => sum + cents(r.amount!), 0),
      query,
    ).toBe(totals.netSpendCents);
    expect(new Set(rows.map((r) => r.transaction_id)).size, query).toBe(
      totals.count,
    );
  }
  expect(
    (
      await app.request("/api/v1/exports/transactions.csv?from=soon", {
        headers: headers(),
      })
    ).status,
  ).toBe(400);
});

test("the JSON holds the household and not one secret", async () => {
  let made!: ReturnType<typeof household>;
  const { app, db } = withApp({
    seed: (db) => {
      made = household(db);
      // A secret in every place one could be.
      const connection = insert(db, "connections", {
        environment: "sandbox",
        item_id: "SECRET-item",
        institution_id: "SECRET-institution",
        name: "First Bank",
        error: "SECRET-error",
      });
      db.prepare("INSERT INTO access_tokens VALUES(?,?)").run(
        connection,
        "SECRET-access",
      );
      const session = insert(db, "link_sessions", {
        connection_id: connection,
        product: "transactions",
        link_state: "complete",
        expires_at: "2026-01-01T00:00:00Z",
        institution_id: "SECRET-session",
        accounts: '["SECRET-session"]',
      });
      db.prepare("INSERT INTO exchange_intents VALUES(?,?,?)").run(
        session,
        "SECRET-intent",
        "2026-01-01",
      );
      db.prepare("INSERT INTO mcp_tokens(hash,scope,label) VALUES(?,?,?)").run(
        "SECRET-hash",
        "read",
        "SECRET-label",
      );
      insert(db, "sync_cursors", {
        connection_id: connection,
        cursor: "SECRET-cursor",
      });
      insert(db, "accounts", {
        kind: "savings",
        connection_id: connection,
        provider_id: "SECRET-account",
        mask: "1234",
      });
      insert(db, "provider_transactions", {
        connection_id: connection,
        provider_id: "SECRET-transaction",
        payload: '{"a":"SECRET-payload"}',
        pending_provider_id: "SECRET-pending",
      });
      const security = insert(db, "securities", {
        connection_id: connection,
        provider_id: "SECRET-security",
        name: "Fund",
      });
      insert(db, "investment_transactions", {
        connection_id: connection,
        provider_id: "SECRET-investment",
        account_id: made.account,
        security_id: security,
        date: "2026-01-02",
        amount_cents: -100,
        payload: '{"a":"SECRET-investment-payload"}',
      });
    },
  });
  const digest = db.prepare("SELECT digest FROM key_check").pluck().get();
  const response = await app.request("/api/v1/exports/everything.json", {
    headers: headers(),
  });
  expect(response.headers.get("content-disposition")).toBe(
    'attachment; filename="budget-buddy-everything_saved-2026-03-10.json"',
  );
  const text = await response.text();
  expect(text).not.toContain("SECRET");
  if (digest) expect(text).not.toContain(String(digest));
  const all = JSON.parse(text);
  expect(all).toMatchObject({ format: "budget-buddy", version: JSON_VERSION });
  expect(Object.keys(all).slice(3)).toEqual(PARTS.map((p) => p.name));
  expect(all.banks).toMatchObject([{ name: "First Bank", state: "active" }]);
  expect(all.transactions).toHaveLength(5);
  expect(
    all.transactions.find((t: { id: string }) => t.id === made.spread),
  ).toMatchObject({ amountCents: -10000, spreadMonths: 3, pending: false });
  expect(all.splits).toHaveLength(2);
  expect(all.transactionTags).toHaveLength(1);
  expect(all.accounts).toHaveLength(3);
});

test("a view's question and a rule are written as JSON, not as text", async () => {
  const { app, db } = withApp();
  insert(db, "saved_views", {
    name: "Mine",
    filters: '{"version":1,"show":"figure","query":{"measure":"net"}}',
  });
  insert(db, "rules", {
    name: "Rule",
    priority: 1,
    conditions: '{"all":[]}',
    actions: '{"excluded":true}',
  });
  const all = await (
    await app.request("/api/v1/exports/everything.json", {
      headers: headers(),
    })
  ).json();
  expect(all.views).toMatchObject([
    { config: { show: "figure", query: { measure: "net" } } },
  ]);
  expect(all.rules).toMatchObject([
    { enabled: true, stop: false, actions: { excluded: true } },
  ]);
});

test("a hundred thousand rows are written as they are read, and nobody waits", async () => {
  const { app, db } = withApp();
  const account = insert(db, "accounts", { kind: "checking", name: "Main" });
  const add = db.prepare(
    "INSERT INTO transactions(id,account_id,date,amount_cents,merchant,notes) VALUES(?,?,?,?,?,?)",
  );
  db.transaction(() => {
    for (let i = 0; i < 100_000; i++)
      add.run(
        randomUUIDv7(),
        account,
        `20${20 + (i % 6)}-0${1 + (i % 9)}-1${i % 10}`,
        -i,
        "Shop " + (i % 300),
        "x".repeat(60),
      );
  })();
  const response = await app.request("/api/v1/exports/transactions.csv", {
    headers: headers(),
  });
  // The longest this thread was held while the file was written.
  let last = performance.now();
  let held = 0;
  const beat = setInterval(() => {
    held = Math.max(held, performance.now() - last);
    last = performance.now();
  }, 5);
  let rows = -1;
  let largest = 0;
  const decoder = new TextDecoder();
  for await (const piece of response.body!) {
    largest = Math.max(largest, piece.length);
    rows += decoder.decode(piece, { stream: true }).split("\r\n").length - 1;
    // What is changed meanwhile is not half in it.
    if (rows < 50_000)
      db.prepare(
        "UPDATE transactions SET merchant='Changed' WHERE rowid=?",
      ).run(rows + 90_000);
  }
  clearInterval(beat);
  expect(rows).toBe(100_000);
  expect(largest).toBeLessThan(80_000);
  // The shared machine can be slow; reading it all here takes far longer.
  expect(held).toBeLessThan(250);
}, 60_000);

test("a download given up or left hanging lets go of the database", async () => {
  const { app, db } = withApp();
  household(db);
  const response = await app.request("/api/v1/exports/everything.json", {
    headers: headers(),
  });
  await response.body!.cancel();

  const add = db.prepare(
    "INSERT INTO tags(name) SELECT 'tag ' || ? || hex(randomblob(500))",
  );
  for (let i = 0; i < 600; i++) add.run(i);
  const reader = exportStream(
    { kind: "json", file: db.name, exportedAt: "now" },
    50,
  ).getReader();
  await reader.read();
  await new Promise((done) => setTimeout(done, 300));
  await expect(
    (async () => {
      while (!(await reader.read()).done);
    })(),
  ).rejects.toThrow("stopped being read");
});

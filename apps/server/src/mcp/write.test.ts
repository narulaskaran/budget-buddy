// What an agent may change, tried through the official client on the demo
// household. Every test takes back what it did, so each starts from the same.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import type { Db } from "@budget-buddy/db/database";
import {
  listTransactions,
  patchTransaction,
  transactionTotals,
  undoBatch,
} from "@budget-buddy/db/transactions";
import { createApp, type App } from "../app.ts";
import { openDemo } from "../demo.ts";
import { headers } from "../test-app.ts";
import { MOST } from "./reply.ts";
import { connect, type Caller, type Row } from "./test-client.ts";

const TODAY = "2026-03-18";
const root = mkdtempSync(join(tmpdir(), "buddy-mcp-write-"));
let app: App;
let db: Db;
let writer: Caller;
let other: Caller;
let close: () => Promise<void>;
let plain: Row[];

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
    sync,
  });
  writer = await connect(app, db, "write", "Tidy bot");
  other = await connect(app, db, "write", "Other bot");
  // Posted spending that nobody has touched.
  plain = listTransactions(db, {}, { limit: 400 }).items.filter(
    (t) =>
      t.type === "regular" &&
      t.amountCents < 0 &&
      !t.pending &&
      !t.splits.length &&
      !t.reviewed &&
      !t.notes &&
      !t.tags.length &&
      !t.recurring &&
      t.categorySource === "provider",
  );
  expect(plain.length).toBeGreaterThan(30);
  close = async () => {
    await sync.stop();
    store.close();
  };
});
afterAll(async () => {
  await close();
  rmSync(root, { recursive: true, force: true });
});
beforeEach(() => void db.exec("SAVEPOINT test"));
afterEach(() => void db.exec("ROLLBACK TO test; RELEASE test"));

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
const row = (id: string) =>
  db.prepare("SELECT * FROM transactions WHERE id=?").get(id) as Row;
const categoryId = (name: string) =>
  db
    .prepare("SELECT id FROM categories WHERE name=? AND deleted_at IS NULL")
    .pluck()
    .get(name) as string;
const change = (args: Row, by = writer) =>
  by.ask("change_transactions", { changes: [args] });
const batches = () =>
  db.prepare("SELECT count(*) FROM audit_batches").pluck().get();
/** Every value a person can see, but not when it was written. */
const picture = () =>
  [
    db
      .prepare(
        `SELECT id, merchant, category_id, category_source, notes, notes_source, type, user_type, rule_type, excluded, reviewed, reviewed_source, needs_review FROM transactions ORDER BY id`,
      )
      .all(),
    db
      .prepare(
        "SELECT transaction_id, tag_id FROM transaction_tags WHERE deleted_at IS NULL ORDER BY 1,2",
      )
      .all(),
    db
      .prepare(
        "SELECT out_id, in_id FROM transfer_pairs WHERE deleted_at IS NULL ORDER BY 1",
      )
      .all(),
    ...["rules", "tags", "saved_views", "dashboards", "dashboard_widgets"].map(
      (table) =>
        db
          .prepare(
            `SELECT id FROM ${table} WHERE deleted_at IS NULL ORDER BY 1`,
          )
          .all(),
    ),
    [transactionTotals(db, {})],
  ]
    .flat()
    .map((part) => JSON.stringify(part));

test("only the write scope gets these tools", async () => {
  const names = async (caller: Caller) =>
    (await caller.client.listTools()).tools.map((t) => t.name);
  const suggest = await names(await connect(app, db, "suggest"));
  expect(suggest).not.toContain("change_transactions");
  const { tools } = await writer.client.listTools();
  const added = tools.filter((t) => !suggest.includes(t.name));
  expect(added.map((t) => t.name)).toEqual([
    "change_transactions",
    "create_rule",
    "link_transfer",
    "unlink_transfer",
    "create_dashboard_widget",
    "schedule_charge",
    "update_scheduled_charge",
    "cancel_scheduled_charge",
    "reconcile_scheduled_charge",
    "sync_now",
    "my_changes",
    "undo_change",
  ]);
  for (const tool of added) {
    expect(tool.annotations?.readOnlyHint).toBe(false);
    expect(tool.inputSchema.additionalProperties, tool.name).toBe(false);
  }
  expect(JSON.stringify(tools).length).toBeLessThan(42_000);
});

test("changes, says what changed, and the same call again does nothing", async () => {
  const before = picture();
  const ids = plain.slice(0, 6).map((t) => t.id);
  const args = {
    changes: [
      {
        transaction_ids: ids.slice(0, 4),
        category: "donations",
        add_tags: ["Party"],
        note: "For the party",
        reviewed: true,
      },
      { transaction_ids: ids.slice(4), category: "Groceries" },
    ],
    create_tags: true,
  };
  const already = plain
    .slice(0, 6)
    .filter(
      (t, i) => t.categoryId === categoryId(i < 4 ? "Donations" : "Groceries"),
    );
  const done = await writer.ask("change_transactions", args);
  expect(done.changed).toEqual({
    category: 6 - already.length,
    note: 4,
    reviewed: 4,
    tag: 4,
  });
  expect(done.skipped).toBeUndefined();
  expect(row(ids[0]!)).toMatchObject({
    category_id: categoryId("Donations"),
    category_source: "agent",
    notes: "For the party",
    notes_source: "agent",
    reviewed: 1,
    reviewed_source: "agent",
  });

  const after = picture();
  const count = batches();
  const again = await writer.ask("change_transactions", args);
  expect(again).toEqual({
    change_id: null,
    transactions_changed: 0,
    changed: {},
    already_so: 18,
  });
  expect(picture()).toEqual(after);
  expect(batches()).toBe(count);

  // Logged under the agent's name, and undone as one.
  const [latest] = (await web("/activity")).items;
  expect(latest).toMatchObject({
    id: done.change_id,
    actor: "agent",
    agent: { name: "Tidy bot" },
    undone: false,
  });
  expect(latest.lines).toHaveLength(5);
  const undone = await writer.ask("undo_change", { change_id: done.change_id });
  expect(undone.left_alone).toBeUndefined();
  expect(picture()).toEqual(before);
  expect(
    (await writer.ask("undo_change", { change_id: done.change_id })).change_id,
  ).toBeNull();
});

test("never replaces what the user chose, wrote, kept or took back", async () => {
  const [chose, wrote, kept, tookBack, untagged, tagged] = plain
    .filter((t) => t.categoryId !== categoryId("Donations"))
    .map((t) => t.id) as [string, string, string, string, string, string];
  const tag = (await web("/tags", { name: "Mine" })).id;
  patchTransaction(db, chose, { categoryId: categoryId("Flights") });
  patchTransaction(db, wrote, { notes: "my note" });
  patchTransaction(db, kept, { reviewed: true });
  const theirs = await change({
    transaction_ids: [tookBack],
    category: "Donations",
    note: "x",
  });
  undoBatch(db, theirs.change_id);
  patchTransaction(db, untagged, { tags: [tag] });
  patchTransaction(db, untagged, { tags: [] });
  patchTransaction(db, tagged, { tags: [tag] });

  const before = picture();
  const ids = [chose, wrote, kept, tookBack, untagged, tagged];
  const { skipped, ...done } = await writer.ask("change_transactions", {
    changes: [
      { transaction_ids: [chose, kept, tookBack], category: "Donations" },
      { transaction_ids: [wrote, tookBack], note: "x" },
      { transaction_ids: [untagged], add_tags: ["Mine"] },
      { transaction_ids: [tagged], remove_tags: ["mine"] },
    ],
  });
  expect(done).toMatchObject({ change_id: null, transactions_changed: 0 });
  expect(
    Object.fromEntries(
      skipped.flatMap((s: Row) =>
        s.transaction_ids.map((id: string) => [
          `${ids.indexOf(id)} ${s.what}`,
          s.why,
        ]),
      ),
    ),
  ).toEqual({
    "0 category": "the user chose its category",
    "1 note": "the user wrote its note",
    "2 category": "already reviewed as it is",
    "3 category": "the user chose its category",
    "3 note": "the user removed its note",
    "4 tag": "the user took that tag off",
    "5 tag": "the user added that tag",
  });
  expect(picture()).toEqual(before);
});

test("the user's later choice stands, also when the agent undoes its own", async () => {
  const [a, b] = plain
    .filter((t) => t.categoryId !== categoryId("Donations"))
    .map((t) => t.id) as [string, string];
  const { change_id } = await change({
    transaction_ids: [a, b],
    category: "Donations",
    note: "from a bot",
  });
  patchTransaction(db, a, { categoryId: categoryId("Flights") });
  const again = await change({
    transaction_ids: [a, b],
    category: "Donations",
  });
  expect(again).toMatchObject({ transactions_changed: 0, already_so: 1 });
  expect(again.skipped[0]).toMatchObject({
    why: "the user chose its category",
    transaction_ids: [a],
  });
  const undone = await writer.ask("undo_change", { change_id });
  expect(undone.left_alone).toEqual([
    {
      about: expect.any(String),
      what: "Category",
      why: "it was changed again since",
    },
  ]);
  expect(row(a)).toMatchObject({
    category_id: categoryId("Flights"),
    category_source: "user",
    notes: null,
  });
  expect(row(b).category_source).toBe("provider");
});

test("each agent undoes only its own work, and lists only its own", async () => {
  const [a] = plain as [Row];
  const { change_id } = await change({ transaction_ids: [a.id], note: "one" });
  const mine = patchTransaction(db, plain[1]!.id, { notes: "user's" }).batch;
  for (const id of [change_id, mine, a.id, "nope"]) {
    const { error, text } = await other.raw("undo_change", { change_id: id });
    expect(error).toBe(true);
    expect(text).toContain("None of your changes");
    expect((await other.raw("my_changes", { change_id: id })).error).toBe(true);
  }
  expect(row(a.id).notes).toBe("one");
  expect((await other.ask("my_changes")).changes).toEqual([]);
  const { changes } = await writer.ask("my_changes");
  expect(changes).toHaveLength(1);
  expect(changes[0]).toMatchObject({
    change_id,
    what: "Wrote a note on a transaction",
    lines: [{ what: "Note", before: "None", after: "one" }],
  });
  // The person may take back anyone's.
  const undone = await web("/undo", { batchId: change_id });
  expect(undone.skipped).toEqual([]);
  expect((await writer.ask("my_changes")).changes[0].undone).toBe(true);
});

test("what no agent may do is refused, whichever way it is tried", async () => {
  const [a] = plain as [Row];
  const account = db.prepare("SELECT id FROM accounts LIMIT 1").pluck().get();
  const before = picture();
  const count = batches();
  const everything = ["read", "suggest", "write"] as const;
  for (const scope of everything) {
    const caller = await connect(app, db, scope);
    // Nothing on offer sounds like it, and guessing a name finds nothing.
    const { tools } = await caller.client.listTools();
    expect(
      tools.filter((t) =>
        /delete|remove|connect|link_bank|token|key|secret|account_/.test(
          t.name,
        ),
      ),
    ).toEqual([]);
    for (const name of [
      "delete_transaction",
      "delete_account",
      "set_amount",
      "create_agent",
      "link_bank",
      "disconnect",
      "sql",
    ])
      expect((await caller.raw(name, { id: a.id })).error, name).toBe(true);
    // Extra words in a tool that exists are not quietly dropped.
    for (const extra of [
      { amount: 1 },
      { amount_cents: 1 },
      { date: "2026-01-01" },
      { description: "x" },
      { deleted: true },
      { deleted_at: "2026-01-01" },
      { account: account },
      { type: "transfer" },
    ]) {
      const { error } = await caller.raw("change_transactions", {
        changes: [{ transaction_ids: [a.id], note: "x", ...extra }],
      });
      expect(error, JSON.stringify(extra)).toBe(true);
    }
    // A token is no use for the web app's own changes.
    const raw = (path: string, method: string) =>
      app.request("/api/v1" + path, {
        method,
        headers: headers({
          authorization: `Bearer ${caller.token}`,
          "content-type": "application/json",
        }),
        body: "{}",
      });
    expect((await raw("/agents", "POST")).status).toBe(403);
    expect((await raw(`/transactions/${a.id}`, "PATCH")).status).toBe(403);
  }
  // An account's id is not a transaction's.
  const odd = await change({
    transaction_ids: [account, "'; DROP TABLE transactions; --"],
    note: "x",
  });
  expect(odd.skipped[0]).toMatchObject({
    why: "no such transaction",
    count: 2,
  });
  expect(picture()).toEqual(before);
  expect(batches()).toBe(count);
});

test("the bank's facts are the same after everything an agent can do", async () => {
  const facts = () =>
    db
      .prepare(
        "SELECT id, account_id, date, amount_cents, description, deleted_at, voided, pending FROM transactions ORDER BY id",
      )
      .all();
  const before = facts();
  await change({
    transaction_ids: plain.slice(0, 20).map((t) => t.id),
    category: "Donations",
    note: "n",
    reviewed: true,
  });
  const rule = {
    name: "All out",
    conditions: [{ field: "amount", op: "between", min: 0, max: 5 }],
    set: { excluded: true },
    apply_to_history: true,
  };
  const { code } = await writer.ask("create_rule", rule);
  await writer.ask("create_rule", { ...rule, code });
  expect(facts()).toEqual(before);
});

test("500 rows a call at most, and long answers stay short", async () => {
  const ids = listTransactions(db, {}, { limit: 1000 }).items.map((t) => t.id);
  expect(ids.length).toBeGreaterThan(501);
  const over = await writer.raw("change_transactions", {
    changes: [
      { transaction_ids: ids.slice(0, 300), note: "x" },
      { transaction_ids: ids.slice(300, 501), note: "x" },
    ],
  });
  expect(over).toMatchObject({ error: true });
  expect(over.text).toContain("500 transactions at most");
  const { text, error } = await writer.raw("change_transactions", {
    changes: [{ transaction_ids: ids.slice(0, 500), category: "Donations" }],
  });
  expect(error).toBe(false);
  expect(text.length).toBeLessThan(MOST);
  const said = JSON.parse(text);
  const skips = (said.skipped as Row[]).reduce((n, s) => n + s.count, 0);
  expect(said.transactions_changed + skips + (said.already_so ?? 0)).toBe(500);
  const listed = await writer.raw("my_changes", { change_id: said.change_id });
  expect(listed.text.length).toBeLessThan(MOST * 1.5);
});

test("a rule is previewed first, and made with that preview's code", async () => {
  const merchant = plain[0]!.merchant;
  const rule = {
    name: "A cleaner name",
    conditions: [{ field: "merchant", value: merchant }],
    set: { category: "Donations", tags: undefined },
    apply_to_history: true,
  };
  const before = picture();
  const preview = await writer.ask("create_rule", rule);
  expect(preview).toMatchObject({ preview: true });
  expect(preview.would_change).toBeGreaterThan(0);
  expect(preview.examples[0].changes.category.to).toBe("Donations");
  expect(picture()).toEqual(before);

  // Not with another rule's code, nor for more than was previewed.
  for (const wrong of [
    { ...rule, code: "nope" },
    { ...rule, set: { category: "Flights" }, code: preview.code },
    { ...rule, apply_to_history: false, code: preview.code },
  ])
    expect((await writer.raw("create_rule", wrong)).error).toBe(true);
  expect(picture()).toEqual(before);

  const made = await writer.ask("create_rule", { ...rule, code: preview.code });
  expect(made.transactions_changed).toBe(preview.would_change);
  expect(row(plain[0]!.id)).toMatchObject({
    category_id: categoryId("Donations"),
    category_source: "rule",
  });
  const after = picture();
  const again = await writer.ask("create_rule", {
    ...rule,
    code: preview.code,
  });
  expect(again).toMatchObject({ change_id: null, rule_id: made.rule_id });
  expect(picture()).toEqual(after);

  // One undo takes back the rule and all it did, and it stays gone.
  const [latest] = (await web("/activity")).items;
  expect(latest.title).toMatch(
    /^Added a rule and categorised \d+ transactions$/,
  );
  await web("/undo", { batchId: made.change_id });
  expect(picture()).toEqual(before);
  const { error, text } = await writer.raw("create_rule", rule);
  expect(error).toBe(true);
  expect(text).toContain("The user removed a rule");
});

test("a rule's code expires when the data moves", async () => {
  const rule = {
    name: "Moves",
    conditions: [{ field: "merchant", value: plain[0]!.merchant }],
    set: { category: "Donations" },
    apply_to_history: true,
  };
  const { code } = await writer.ask("create_rule", rule);
  patchTransaction(db, plain[0]!.id, { categoryId: categoryId("Flights") });
  const { error, text } = await writer.raw("create_rule", { ...rule, code });
  expect(error).toBe(true);
  expect(text).toContain("Preview again");
  expect(row(plain[0]!.id).category_id).toBe(categoryId("Flights"));
});

test("a rule without history leaves the past alone", async () => {
  const rule = {
    name: "From now on",
    match: "any",
    conditions: [
      { field: "amount", op: "between", min: 12.34 },
      { field: "direction", value: "in", not: true },
    ],
    set: { note: "x" },
  };
  const { code, matches } = await writer.ask("create_rule", rule);
  expect(matches).toBeGreaterThan(0);
  const made = await writer.ask("create_rule", { ...rule, code });
  expect(made.transactions_changed).toBe(0);
  expect(row(plain[0]!.id).notes).toBeNull();
  const { conditions } = db
    .prepare("SELECT conditions FROM rules WHERE id=?")
    .get(made.rule_id) as Row;
  expect(JSON.parse(conditions)).toEqual({
    any: [
      { field: "amount", op: "between", value: { minCents: 1234 } },
      { field: "direction", op: "eq", value: "in", not: true },
    ],
  });
  for (const bad of [
    { conditions: [{ field: "amount", op: "between" }] },
    { conditions: [{ field: "amount", op: "contains", value: "1" }] },
    { conditions: [{ field: "merchant" }] },
    { conditions: [{ field: "account", value: "Nowhere bank" }] },
    { set: {} },
    { set: { category: "Nothing like it" } },
  ])
    expect((await writer.raw("create_rule", { ...rule, ...bad })).error).toBe(
      true,
    );
});

test("transfers link and unlink, and money is counted once", async () => {
  const pair = db
    .prepare(
      `SELECT p.out_id outId, p.in_id inId FROM transfer_pairs p
 JOIN transactions o ON o.id=p.out_id JOIN transactions i ON i.id=p.in_id
 WHERE p.deleted_at IS NULL AND o.type_reason='transfer-pair' AND i.type_reason='transfer-pair' LIMIT 1`,
    )
    .get() as Row;
  const before = picture();
  const spent = () => transactionTotals(db, {}).netSpendCents;
  const start = spent();
  const size = -row(pair.outId).amount_cents;

  // They found each other, so saying nothing changes nothing.
  const vague = await writer.raw("unlink_transfer", {
    transaction_id: pair.outId,
  });
  expect(vague.error).toBe(true);
  expect(picture()).toEqual(before);
  const apart = await writer.ask("unlink_transfer", {
    transaction_id: pair.inId,
    money_out_is: "spending",
  });
  expect(row(pair.outId).type).toBe("regular");
  expect(spent()).toBe(start + size);
  expect(
    (
      await writer.ask("unlink_transfer", {
        transaction_id: pair.inId,
        money_out_is: "spending",
      })
    ).change_id,
  ).toBeNull();

  // Back together by hand, which also takes back what it said before.
  const link = { out_id: pair.outId, in_id: pair.inId };
  const joined = await writer.ask("link_transfer", link);
  expect(joined.linked).toBe(true);
  expect(spent()).toBe(start);
  expect((await writer.ask("link_transfer", link)).change_id).toBeNull();
  await writer.ask("undo_change", { change_id: joined.change_id });
  expect(spent()).toBe(start + size);
  await writer.ask("undo_change", { change_id: apart.change_id });
  expect(picture()).toEqual(before);
});

test("a link the user broke, or a side they decided, stays so", async () => {
  // Two ordinary rows of one amount in two accounts, made for this.
  const [out] = plain as [Row];
  const elsewhere = db
    .prepare(
      "SELECT id FROM accounts WHERE id<>? AND currency='USD' AND kind<>'loan' LIMIT 1",
    )
    .pluck()
    .get(out.accountId) as string;
  const into = db
    .prepare(
      "INSERT INTO transactions(account_id,date,amount_cents,merchant,description) VALUES(?,?,?,'Moved','Moved') RETURNING id",
    )
    .pluck()
    .get(elsewhere, out.date, -out.amountCents) as string;
  patchTransaction(db, into, { notes: "wakes typing" });
  const link = { out_id: out.id, in_id: into };
  for (const wrong of [
    { out_id: into, in_id: out.id },
    { out_id: out.id, in_id: out.id },
    { out_id: plain[1]!.id, in_id: into },
    { out_id: out.id, in_id: "nothing" },
  ])
    expect((await writer.raw("link_transfer", wrong)).error).toBe(true);

  const { change_id } = await writer.ask("link_transfer", link);
  expect([row(out.id).type, row(into).type]).toEqual(["transfer", "transfer"]);
  // Another agent may take apart what an agent linked, but not what a person did.
  undoBatch(db, change_id);
  expect((await writer.raw("link_transfer", link)).text).toContain(
    "The user took this link apart",
  );
  patchTransaction(db, plain[2]!.id, { type: "regular" });
  const twin = db
    .prepare(
      "INSERT INTO transactions(account_id,date,amount_cents,merchant,description) VALUES(?,?,?,'Twin','Twin') RETURNING id",
    )
    .pluck()
    .get(
      db
        .prepare(
          "SELECT id FROM accounts WHERE id<>? AND currency='USD' AND kind<>'loan' LIMIT 1",
        )
        .pluck()
        .get(plain[2]!.accountId),
      plain[2]!.date,
      -plain[2]!.amountCents,
    ) as string;
  expect(
    (
      await writer.raw("link_transfer", {
        out_id: plain[2]!.id,
        in_id: twin,
      })
    ).text,
  ).toContain("The user decided what the money out is");
});

test("a chart is pinned once, and comes off with one undo", async () => {
  const before = picture();
  const chart = {
    name: "Eating out",
    show: "bars",
    dashboard: "From my bot",
    measure: "spending",
    range: { last: 6, unit: "month" },
    group_by: ["month"],
    categories: ["Groceries"],
  };
  const made = await writer.ask("create_dashboard_widget", chart);
  expect(made).toMatchObject({
    dashboard: "From my bot",
    made_dashboard: true,
  });
  const view = (await web("/views")).items.find(
    (v: Row) => v.name === "Eating out",
  );
  expect(view.missing).toEqual([]);
  expect(view.query.groupBy).toEqual(["month"]);
  const again = await writer.ask("create_dashboard_widget", chart);
  expect(again.change_id).toBeNull();
  // The question is checked before anything is saved.
  expect(
    (
      await writer.raw("create_dashboard_widget", {
        ...chart,
        name: "No",
        show: "figure",
      })
    ).error,
  ).toBe(true);
  await writer.ask("undo_change", { change_id: made.change_id });
  expect(picture()).toEqual(before);
});

test("the feed says who, what, before and after, and filters", async () => {
  const [a, b] = plain as [Row, Row];
  await change({ transaction_ids: [a.id], note: "one" });
  await change({ transaction_ids: [b.id], note: "two" }, other);
  const mine = patchTransaction(db, b.id, { excluded: true }).batch;
  const all = await web("/activity?limit=3");
  expect(all.items.map((i: Row) => i.agent?.name ?? "You")).toEqual([
    "You",
    "Other bot",
    "Tidy bot",
  ]);
  expect(all.items[0]).toMatchObject({
    id: mine,
    title: "Left out a transaction",
    lines: [{ what: "Totals", before: "Counted", after: "Left out" }],
  });
  expect(all.items[0].lines[0].transactionId).toBe(b.id);
  expect(all.agents.map((g: Row) => g.name)).toEqual(["Other bot", "Tidy bot"]);
  const theirs = await web(`/activity?by=${other.agent.id}`);
  expect(theirs.items).toHaveLength(1);
  const next = await web(`/activity?limit=1&cursor=${all.nextCursor}`);
  expect(all.items.map((i: Row) => i.id)).not.toContain(next.items[0]?.id);

  await web("/undo", { batchId: mine });
  const [undo, original] = (await web("/activity?by=user&limit=2")).items;
  expect(undo).toMatchObject({
    title: "Undid: left out a transaction",
    undo: true,
  });
  expect(original).toMatchObject({ id: mine, undone: true });
  // Undoing the undo brings it back.
  await web("/undo", { batchId: undo.id });
  expect((await web(`/activity/${mine}`)).undone).toBe(false);
  expect(row(b.id).excluded).toBe(1);
});

test("a charge that is coming is scheduled, shown, undone, and refused when it is a repeat", async () => {
  const count = batches();
  const done = await writer.ask("schedule_charge", {
    merchant: "Water Board",
    amount: 87.5,
    due: "2026-03-27",
    note: "From the March email",
  });
  expect(done.what).toBe("Scheduled.");
  expect(done.charge).toMatchObject({
    merchant: "Water Board",
    amount: 87.5,
    due: "2026-03-27",
    state: "expected",
    note: "From the March email",
  });
  const mine = await writer.ask("my_changes", { change_id: done.change_id });
  expect(mine.changes[0].what).toMatch(/scheduled charge/i);

  // The same call again changes nothing.
  const again = await writer.ask("schedule_charge", {
    merchant: "Water Board",
    amount: 87.5,
    due: "2026-03-27",
  });
  expect(again).toMatchObject({
    note: expect.stringMatching(/Nothing changed/),
  });
  expect(again.change_id).toBeUndefined();
  // A revised bill is the same charge, changed: not a second one.
  const revised = await writer.raw("schedule_charge", {
    merchant: "Water Board",
    amount: 90,
    due: "2026-03-28",
  });
  expect(revised.error).toBe(true);
  expect(revised.text).toContain(done.charge.id);

  // The user's own pages say the same, to the cent.
  const list = await writer.ask("scheduled_charges");
  expect(list.charges.map((c: Row) => c.merchant)).toEqual(["Water Board"]);
  const summary = await web("/recurrings/summary?month=2026-03");
  expect(summary.scheduled.map((c: Row) => c.merchant)).toEqual([
    "Water Board",
  ]);

  const moved = await writer.ask("update_scheduled_charge", {
    id: done.charge.id,
    amount: 91.25,
  });
  expect(moved.charge.amount).toBe(91.25);
  const undone = await writer.ask("undo_change", {
    change_id: moved.change_id,
  });
  expect(undone.change_id).toBeTruthy();
  expect((await writer.ask("scheduled_charges")).charges[0].amount).toBe(87.5);

  await writer.ask("undo_change", { change_id: done.change_id });
  expect((await writer.ask("scheduled_charges")).charges).toEqual([]);
  expect(batches()).toBeGreaterThan(count as number);
});

test("it is missed when nothing comes, and the agent is told", async () => {
  const made = await writer.ask("schedule_charge", {
    merchant: "Gas Utility",
    amount: 64,
    due: "2026-03-10",
  });
  const summary = await writer.ask("month_summary");
  expect(summary.scheduled_charges_never_arrived).toEqual([
    {
      id: made.charge.id,
      merchant: "Gas Utility",
      amount: 64,
      due: "2026-03-10",
      days_late: 8,
    },
  ]);
  const missed = await writer.ask("scheduled_charges", { state: "missed" });
  expect(missed.missed).toBe(1);
  const gone = await writer.ask("cancel_scheduled_charge", {
    id: made.charge.id,
  });
  expect(gone.charge.state).toBe("cancelled");
  expect(
    (await writer.ask("month_summary")).scheduled_charges_never_arrived,
  ).toBeUndefined();
});

test("a charge can be matched to a transaction by hand, but only a charge", async () => {
  const made = await writer.ask("schedule_charge", {
    merchant: "Gas Utility",
    amount: 64,
    due: "2026-03-10",
  });
  const spend = plain[0]!;
  const done = await writer.ask("reconcile_scheduled_charge", {
    id: made.charge.id,
    transaction_id: spend.id,
  });
  expect(done.charge.state).toBe("matched");
  expect(done.charge.matched_transaction.id).toBe(spend.id);
  const refused = await writer.raw("cancel_scheduled_charge", {
    id: made.charge.id,
  });
  expect(refused.error).toBe(true);
  expect(refused.text).toMatch(/already happened/);
  const income = listTransactions(db, {}, { limit: 400 }).items.find(
    (t) => t.amountCents > 0,
  )!;
  const other2 = await writer.ask("schedule_charge", {
    merchant: "Phone Co",
    amount: 40,
    due: "2026-03-25",
  });
  const bad = await writer.raw("reconcile_scheduled_charge", {
    id: other2.charge.id,
    transaction_id: income.id,
  });
  expect(bad.error).toBe(true);
});

test("bad input is told to the agent in words", async () => {
  for (const args of [
    { merchant: "Water Board", amount: 10, due: "2026-02-30" },
    { merchant: "Water Board", amount: 10, due: "2020-01-01" },
    { merchant: "Water Board", amount: 10.005, due: "2026-03-27" },
    {
      merchant: "Water Board",
      amount: 10,
      due: "2026-03-27",
      category: "Nope",
    },
  ]) {
    const refused = await writer.raw("schedule_charge", args);
    expect(refused.error, JSON.stringify(args)).toBe(true);
  }
  expect((await writer.ask("scheduled_charges")).charges).toEqual([]);
});

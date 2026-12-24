// The rules against a stand-in for the bank sync: rows are inserted and changed
// with the SQL a sync uses, then the rules and typing run in that transaction.
import { describe, expect, test } from "vitest";
import { write, type Db } from "../src/database.ts";
import { answerReview } from "../src/review.ts";
import {
  applyHistory,
  applyRules,
  countRules,
  createRule,
  deleteRule,
  listRules,
  previewRules,
  reorderRules,
  updateRule,
  type RuleDefinition,
} from "../src/rules.ts";
import { createTag } from "../src/tags.ts";
import {
  applyBulk,
  getTransaction,
  patchTransaction,
  setSplits,
  undoBatch,
} from "../src/transactions.ts";
import { retype } from "../src/typing.ts";
import { migrations, start } from "../src/storage.ts";
import { paths, setup } from "./helpers.ts";

type Bank = {
  merchant?: string;
  description?: string;
  amountCents?: number;
  pending?: boolean;
  plaidPrimary?: string | null;
  plaidDetailed?: string | null;
  account?: string;
};

function world() {
  const { db } = setup();
  const one = (sql: string, ...args: unknown[]) =>
    db
      .prepare(sql + " RETURNING id")
      .pluck()
      .get(...args) as string;
  const checking = one("INSERT INTO accounts(kind) VALUES('checking')");
  const savings = one("INSERT INTO accounts(kind) VALUES('savings')");
  const group = one("INSERT INTO category_groups(name) VALUES('Living')");
  const category = (name: string) =>
    one("INSERT INTO categories(name,group_id) VALUES(?,?)", name, group);
  const food = category("Food");
  const fun = category("Fun");
  const plaid = category("Restaurants");
  const moves = one(
    "INSERT INTO category_groups(name,type) VALUES('Own accounts','transfer')",
  );
  const [moved, stash] = ["Moved", "Stash"].map((name) =>
    one("INSERT INTO categories(name,group_id) VALUES(?,?)", name, moves),
  ) as [string, string];
  db.prepare(
    "INSERT INTO category_provider_keys(provider_key,category_id) VALUES('FOOD_AND_DRINK',?)",
  ).run(plaid);
  const tag = (name: string) => createTag(db, name).id;

  const insert = (b: Bank = {}) =>
    one(
      `INSERT INTO transactions(account_id,date,amount_cents,merchant,description,pending,plaid_primary,plaid_detailed)
 VALUES(?,'2026-03-01',?,?,?,?,?,?)`,
      b.account ?? checking,
      b.amountCents ?? -1000,
      b.merchant ?? "Corner Cafe",
      b.description ?? "CARD CORNER CAFE",
      Number(b.pending ?? false),
      b.plaidPrimary ?? null,
      b.plaidDetailed ?? null,
    );
  /** One sync: the bank's changes, then rules, then typing, all or nothing. */
  const sync = (change: () => string[]) => {
    let ids: string[] = [];
    write(db, () => {
      ids = change();
      applyRules(db, ids);
      retype(db);
    });
    return ids;
  };
  const arrive = (b: Bank = {}) => sync(() => [insert(b)])[0]!;
  return {
    db,
    checking,
    savings,
    food,
    fun,
    plaid,
    moved,
    stash,
    tag,
    insert,
    sync,
    arrive,
  };
}

const merchantIs = (
  value: string,
  actions: RuleDefinition["actions"],
  extra: Partial<RuleDefinition> = {},
): RuleDefinition => ({
  name: `When the merchant is ${value}`,
  conditions: { all: [{ field: "merchant", op: "eq", value }] },
  actions,
  ...extra,
});

const state = (db: Db, id: string) => {
  const t = getTransaction(db, id);
  return {
    merchant: t.merchant,
    categoryId: t.categoryId,
    categorySource: t.categorySource,
    notes: t.notes,
    excluded: t.excluded,
    reviewed: t.reviewed,
    ruleType: t.ruleType,
    type: t.type,
    tags: t.tags.map((x) => x.id).sort(),
  };
};

/** Every stored transaction and tag link, without the sync sequence. */
const everything = (db: Db) => ({
  transactions: db
    .prepare(
      `SELECT id,merchant,merchant_source,category_id,category_source,notes,notes_source,
 excluded,excluded_source,reviewed,reviewed_source,rule_type,user_type,type,type_reason,needs_review
 FROM transactions ORDER BY id`,
    )
    .all(),
  tags: db
    .prepare(
      "SELECT transaction_id,tag_id FROM transaction_tags WHERE deleted_at IS NULL ORDER BY 1,2",
    )
    .all(),
});
const sequence = (db: Db) =>
  db.prepare("SELECT seq FROM sync_clock").pluck().get();

const allActions = (w: ReturnType<typeof world>, tags: string[]) =>
  merchantIs("Corner Cafe", {
    categoryId: w.moved,
    merchant: "Cafe",
    note: "coffee",
    excluded: true,
    reviewed: true,
    type: "transfer",
    tags,
  });

describe("through a sync", () => {
  test("every action lands on a new row before it is typed", () => {
    const w = world();
    const tag = w.tag("work");
    createRule(w.db, allActions(w, [tag]));
    const id = w.arrive();
    expect(state(w.db, id)).toEqual({
      merchant: "Cafe",
      categoryId: w.moved,
      categorySource: "rule",
      notes: "coffee",
      excluded: true,
      reviewed: true,
      ruleType: "transfer",
      type: "transfer",
      tags: [tag],
    });
    expect(getTransaction(w.db, id).typeReason).toBe("rule");
  });

  test("running the same rules again writes nothing", () => {
    const w = world();
    createRule(w.db, allActions(w, [w.tag("work")]));
    // A condition on what the first rule renames must not flip on a rerun.
    createRule(w.db, merchantIs("Cafe", { categoryId: w.stash }));
    const id = w.arrive();
    const before = sequence(w.db);
    expect(applyRules(w.db, [id, id])).toEqual({ changed: 0 });
    expect(previewRules(w.db).count).toBe(0);
    expect(sequence(w.db)).toBe(before);
    expect(state(w.db, id).categoryId).toBe(w.stash);
  });

  test("a changed row is judged again and falls back to the bank", () => {
    const w = world();
    const tag = w.tag("work");
    createRule(w.db, {
      name: "Small coffee",
      conditions: {
        all: [
          { field: "description", op: "contains", value: "cafe" },
          { field: "amount", op: "between", value: { maxCents: 2000 } },
        ],
      },
      actions: {
        categoryId: w.moved,
        merchant: "Cafe",
        note: "coffee",
        excluded: true,
        reviewed: true,
        type: "transfer",
        tags: [tag],
      },
    });
    const id = w.arrive({ plaidPrimary: "FOOD_AND_DRINK" });
    w.sync(() => {
      w.db
        .prepare("UPDATE transactions SET amount_cents=-5000 WHERE id=?")
        .run(id);
      return [id];
    });
    expect(state(w.db, id)).toEqual({
      merchant: "Corner Cafe",
      categoryId: w.plaid,
      categorySource: "provider",
      notes: null,
      excluded: false,
      reviewed: false,
      ruleType: null,
      type: "regular",
      tags: [],
    });
  });

  test("the rules' writes go with the sync when it fails", () => {
    const w = world();
    createRule(w.db, allActions(w, [w.tag("work")]));
    const before = everything(w.db);
    expect(() =>
      w.sync(() => {
        const id = w.insert();
        applyRules(w.db, [id]);
        throw new Error("the bank hung up");
      }),
    ).toThrow("the bank hung up");
    expect(everything(w.db)).toEqual(before);
  });

  test("a posted row keeps who chose what on its pending row", () => {
    const w = world();
    const mine = w.tag("mine");
    const unwanted = w.tag("unwanted");
    createRule(w.db, allActions(w, [unwanted]));
    const pending = w.arrive({ pending: true });
    patchTransaction(w.db, pending, {
      notes: "my own",
      excluded: false,
      tags: [mine],
    });
    // What the sync does: copy the values, move the live tags, drop the old row.
    const posted = w.sync(() => {
      const id = w.insert({ merchant: "CORNER CAFE POSTED" });
      w.db
        .prepare("UPDATE transactions SET bank_merchant=merchant WHERE id=?")
        .run(id);
      w.db
        .prepare(
          `UPDATE transactions SET (notes,excluded,reviewed,rule_type,merchant,merchant_source,category_id,category_source,pending_transaction_id)
 = (SELECT notes,excluded,reviewed,rule_type,merchant,merchant_source,category_id,category_source,id FROM transactions WHERE id=?) WHERE id=?`,
        )
        .run(pending, id);
      w.db
        .prepare(
          "UPDATE transaction_tags SET transaction_id=? WHERE transaction_id=? AND deleted_at IS NULL",
        )
        .run(id, pending);
      w.db
        .prepare(
          "UPDATE transactions SET deleted_at=datetime('now') WHERE id=?",
        )
        .run(pending);
      return [id];
    })[0]!;
    // The posted name no longer matches, so what the rule wrote goes back to
    // the posted row's own facts, and the user's choices stay.
    expect(state(w.db, posted)).toMatchObject({
      merchant: "CORNER CAFE POSTED",
      categoryId: null,
      notes: "my own",
      excluded: false,
      reviewed: false,
      ruleType: null,
      tags: [mine],
    });
    updateRule(w.db, listRules(w.db, { limit: 1 }).items[0]!.id, {
      conditions: {
        all: [{ field: "merchant", op: "contains", value: "cafe" }],
      },
    });
    applyHistory(w.db, previewRules(w.db).token);
    expect(state(w.db, posted)).toMatchObject({
      notes: "my own",
      excluded: false,
      reviewed: true,
      // The tag taken off the pending row stays off.
      tags: [mine],
    });
  });

  test("a tag taken off a pending row stays off the posted one", () => {
    const w = world();
    const tag = w.tag("work");
    createRule(w.db, merchantIs("Corner Cafe", { tags: [tag] }));
    const pending = w.arrive({ pending: true });
    patchTransaction(w.db, pending, { tags: [] });
    const posted = w.sync(() => {
      const id = w.insert();
      w.db
        .prepare("UPDATE transactions SET pending_transaction_id=? WHERE id=?")
        .run(pending, id);
      return [id];
    })[0]!;
    expect(state(w.db, posted).tags).toEqual([]);
    applyRules(w.db, [posted]);
    expect(state(w.db, posted).tags).toEqual([]);
  });

  test("an answer remembered in To Review works as stored", () => {
    const w = world();
    const first = w.arrive({
      merchant: "Roommate",
      amountCents: -90000,
      plaidPrimary: "TRANSFER_OUT",
    });
    answerReview(w.db, first, {
      choice: "spending",
      remember: true,
      categoryId: w.food,
    });
    const next = w.arrive({
      merchant: "Roommate",
      amountCents: -95000,
      plaidPrimary: "TRANSFER_OUT",
    });
    expect(state(w.db, next)).toMatchObject({
      categoryId: w.food,
      categorySource: "rule",
      ruleType: "regular",
      type: "regular",
    });
    expect(getTransaction(w.db, next).needsReview).toBe(false);
    const incoming = w.arrive({
      merchant: "Roommate",
      amountCents: 95000,
      plaidPrimary: "TRANSFER_IN",
    });
    expect(state(w.db, incoming).ruleType).toBeNull();
    expect(listRules(w.db, { limit: 10 }).items[0]).toMatchObject({
      enabled: true,
      offReason: null,
    });
  });
});

describe("the user's choice", () => {
  test("no rule overrides it, and clearing it brings the rule back", () => {
    const w = world();
    const id = w.arrive();
    const tag = w.tag("work");
    patchTransaction(w.db, id, {
      categoryId: w.fun,
      merchant: "My cafe",
      notes: "mine",
      excluded: false,
      reviewed: false,
      type: "regular",
    });
    // By description: the merchant now goes by the user's name for it.
    createRule(w.db, {
      ...allActions(w, [tag]),
      conditions: {
        all: [{ field: "description", op: "contains", value: "cafe" }],
      },
    });
    const chosen = {
      merchant: "My cafe",
      categoryId: w.fun,
      categorySource: "user",
      notes: "mine",
      excluded: false,
      reviewed: false,
      ruleType: null,
      type: "regular",
    };
    const preview = previewRules(w.db);
    expect(preview).toMatchObject({ count: 1, protectedCount: 1 });
    applyHistory(w.db, preview.token);
    applyRules(w.db, [id]);
    expect(state(w.db, id)).toEqual({ ...chosen, tags: [tag] });

    const cleared = patchTransaction(w.db, id, {
      categoryId: null,
      merchant: null,
      notes: null,
      excluded: null,
      reviewed: null,
      type: null,
    });
    const ruled = {
      merchant: "Cafe",
      categoryId: w.moved,
      categorySource: "rule",
      notes: "coffee",
      excluded: true,
      reviewed: true,
      ruleType: "transfer",
      type: "transfer",
      tags: [tag],
    };
    expect(state(w.db, id)).toEqual(ruled);
    // One undo takes back the clearing and what the rules put there.
    expect(undoBatch(w.db, cleared.batch!).skipped).toEqual([]);
    expect(state(w.db, id)).toEqual({ ...chosen, tags: [tag] });
    applyRules(w.db, [id]);
    expect(state(w.db, id)).toEqual({ ...chosen, tags: [tag] });
  });

  test("clearing one value leaves the others alone", () => {
    const w = world();
    const id = w.arrive();
    patchTransaction(w.db, id, { categoryId: w.fun });
    createRule(
      w.db,
      merchantIs("Corner Cafe", { categoryId: w.food, note: "coffee" }),
    );
    patchTransaction(w.db, id, { categoryId: null });
    expect(state(w.db, id)).toMatchObject({ categoryId: w.food, notes: null });
  });

  test("clearing in bulk brings the rule back too", () => {
    const w = world();
    createRule(w.db, merchantIs("Corner Cafe", { categoryId: w.food }));
    const ids = [w.arrive(), w.arrive()];
    applyBulk(w.db, { ids }, 2, { categoryId: w.fun });
    applyBulk(w.db, { ids }, 2, { categoryId: null });
    for (const id of ids) expect(state(w.db, id).categoryId).toBe(w.food);
  });

  test("a split transaction keeps its categories", () => {
    const w = world();
    const id = w.arrive();
    setSplits(w.db, id, [
      { categoryId: w.fun, amountCents: -400 },
      { categoryId: null, amountCents: -600 },
    ]);
    createRule(w.db, merchantIs("Corner Cafe", { categoryId: w.food }));
    expect(previewRules(w.db)).toMatchObject({ count: 0, protectedCount: 1 });
  });

  test("an agent's choice is kept like the user's", () => {
    const w = world();
    const id = w.arrive();
    patchTransaction(
      w.db,
      id,
      { categoryId: w.fun, notes: "agent" },
      { actor: "agent", actorId: "a" },
    );
    createRule(
      w.db,
      merchantIs("Corner Cafe", { categoryId: w.food, note: "coffee" }),
    );
    applyRules(w.db, [id]);
    expect(state(w.db, id)).toMatchObject({
      categoryId: w.fun,
      notes: "agent",
    });
  });

  test("a tag the user took off stays off, and theirs stay on", () => {
    const w = world();
    const ruled = w.tag("ruled");
    const mine = w.tag("mine");
    const rule = createRule(w.db, merchantIs("Corner Cafe", { tags: [ruled] }));
    const id = w.arrive();
    const removed = patchTransaction(w.db, id, { tags: [mine] });
    applyRules(w.db, [id]);
    expect(state(w.db, id).tags).toEqual([mine]);
    expect(previewRules(w.db)).toMatchObject({ count: 0, protectedCount: 1 });
    // Undoing the removal hands the tag back to the rule.
    undoBatch(w.db, removed.batch!);
    expect(state(w.db, id).tags).toEqual([ruled]);
    deleteRule(w.db, rule.id);
    applyRules(w.db, [id]);
    expect(state(w.db, id).tags).toEqual([]);
  });
});

describe("a rule that changes after it was applied", () => {
  for (const [how, change] of [
    [
      "edited",
      (w: ReturnType<typeof world>, id: string) =>
        updateRule(w.db, id, { actions: { note: "other" } }),
    ],
    [
      "switched off",
      (w: ReturnType<typeof world>, id: string) =>
        updateRule(w.db, id, { enabled: false }),
    ],
    [
      "deleted",
      (w: ReturnType<typeof world>, id: string) => deleteRule(w.db, id),
    ],
  ] as const)
    test(`${how}: history keeps it until applied again, then falls back`, () => {
      const w = world();
      const tag = w.tag("work");
      const rule = createRule(w.db, allActions(w, [tag]));
      const plain = w.arrive({ plaidPrimary: "FOOD_AND_DRINK" });
      const mine = w.arrive();
      patchTransaction(w.db, mine, { categoryId: w.stash, notes: "mine" });
      const before = everything(w.db);
      change(w, rule.id);
      expect(everything(w.db)).toEqual(before);
      const preview = previewRules(w.db);
      expect(preview.count).toBe(2);
      applyHistory(w.db, preview.token);
      expect(state(w.db, plain)).toEqual({
        merchant: "Corner Cafe",
        categoryId: w.plaid,
        categorySource: "provider",
        notes: how === "edited" ? "other" : null,
        excluded: false,
        reviewed: false,
        ruleType: null,
        type: "regular",
        tags: [],
      });
      expect(state(w.db, mine)).toMatchObject({
        categoryId: w.stash,
        categorySource: "user",
        notes: "mine",
      });
    });
});

describe("applying to history", () => {
  test("changes exactly what the preview said and undoes as one batch", () => {
    const w = world();
    const tag = w.tag("work");
    const ids = [w.arrive(), w.arrive(), w.arrive({ merchant: "Other" })];
    createRule(w.db, allActions(w, [tag]));
    const before = everything(w.db);
    const preview = previewRules(w.db);
    expect(everything(w.db)).toEqual(before);
    expect(preview.count).toBe(2);
    expect(preview.sample.map((s) => s.id).sort()).toEqual(
      [ids[0], ids[1]].sort(),
    );
    expect(preview.sample[0]).toMatchObject({
      before: {
        merchant: "Corner Cafe",
        categoryId: null,
        type: "regular",
        note: null,
        excluded: false,
        reviewed: false,
        tagIds: [],
      },
      after: {
        merchant: "Cafe",
        categoryId: w.moved,
        type: "transfer",
        note: "coffee",
        excluded: true,
        reviewed: true,
        tagIds: [tag],
      },
    });
    const applied = applyHistory(w.db, preview.token);
    expect(applied.count).toBe(2);
    for (const sample of preview.sample) {
      const after = state(w.db, sample.id);
      expect({
        merchant: after.merchant,
        categoryId: after.categoryId,
        type: after.type,
        note: after.notes,
        excluded: after.excluded,
        reviewed: after.reviewed,
        tagIds: after.tags,
      }).toEqual(sample.after);
    }
    expect(state(w.db, ids[2]!).categoryId).toBeNull();
    expect(undoBatch(w.db, applied.batch!).skipped).toEqual([]);
    expect(everything(w.db)).toEqual(before);
    // The token of an applied preview no longer fits the applied state.
    const again = applyHistory(w.db, previewRules(w.db).token);
    expect(() => applyHistory(w.db, preview.token)).toThrow(/changed/);
    expect(again.count).toBe(2);
  });

  test.each([
    ["a new matching row", (w: ReturnType<typeof world>) => void w.insert()],
    [
      "a changed value",
      (w: ReturnType<typeof world>, id: string) =>
        void patchTransaction(w.db, id, { categoryId: w.fun }),
    ],
    [
      "a changed rule",
      (w: ReturnType<typeof world>) =>
        void createRule(w.db, merchantIs("Corner Cafe", { note: "x" })),
    ],
  ])("is refused after %s", (_, change) => {
    const w = world();
    const id = w.arrive();
    createRule(w.db, merchantIs("Corner Cafe", { categoryId: w.food }));
    const { token } = previewRules(w.db);
    change(w, id);
    const before = everything(w.db);
    expect(() => applyHistory(w.db, token)).toThrow(/Preview again/);
    expect(everything(w.db)).toEqual(before);
  });

  test("a draft preview applies once the draft is saved", () => {
    const w = world();
    w.arrive();
    const first = createRule(
      w.db,
      merchantIs("Corner Cafe", { categoryId: w.food }),
    );
    createRule(w.db, merchantIs("Corner Cafe", { note: "later" }));
    const draft = merchantIs("Corner Cafe", { categoryId: w.fun });
    const added = previewRules(w.db, draft);
    expect(added.sample[0]!.after).toMatchObject({
      categoryId: w.fun,
      note: "later",
    });
    // An edit of the first rule keeps its place, ahead of the second.
    const edited = previewRules(w.db, {
      ...merchantIs("Corner Cafe", { note: "first", categoryId: w.fun }),
      id: first.id,
    });
    expect(edited.sample[0]!.after).toMatchObject({
      categoryId: w.fun,
      note: "later",
    });
    expect(
      previewRules(w.db, { ...draft, id: first.id, enabled: false }).sample[0]!
        .after.categoryId,
    ).toBeNull();
    createRule(w.db, draft);
    expect(applyHistory(w.db, added.token).count).toBe(1);
  });

  test("undo after later edits leaves those edits alone", () => {
    const w = world();
    const tag = w.tag("work");
    const [a, b, c] = [w.arrive(), w.arrive(), w.arrive()];
    createRule(w.db, allActions(w, [tag]));
    const { batch } = applyHistory(w.db, previewRules(w.db).token);
    patchTransaction(w.db, a!, {
      categoryId: w.stash,
      excluded: false,
      tags: [],
    });
    // A later sync run changes what the batch wrote on another row.
    write(w.db, () => {
      w.db
        .prepare(
          "UPDATE transactions SET notes='tea', excluded=0, excluded_source='none' WHERE id=?",
        )
        .run(b);
    });
    const { skipped } = undoBatch(w.db, batch!);
    expect(state(w.db, a!)).toEqual({
      merchant: "Corner Cafe",
      categoryId: w.stash,
      categorySource: "user",
      notes: null,
      excluded: false,
      reviewed: false,
      ruleType: null,
      type: "regular",
      tags: [],
    });
    expect(state(w.db, b!)).toMatchObject({
      notes: "tea",
      excluded: false,
      categoryId: null,
    });
    expect(state(w.db, c!)).toMatchObject({
      notes: null,
      excluded: false,
      categoryId: null,
    });
    expect(skipped.map((s) => [s.rowId === a, s.field]).sort()).toEqual(
      expect.arrayContaining([
        [false, "notes"],
        [true, "category_id"],
        [true, "excluded"],
      ]),
    );
    // Who set a value is not listed beside the value.
    expect(skipped.map((s) => s.field)).not.toContain("excluded_source");
    expect(skipped.map((s) => s.field)).not.toContain("notes_source");
  });
});

describe("managing rules", () => {
  test("reorder changes which wins", () => {
    const w = world();
    const a = createRule(
      w.db,
      merchantIs("Corner Cafe", { categoryId: w.food }),
    );
    const b = createRule(
      w.db,
      merchantIs("Corner Cafe", { categoryId: w.fun }),
    );
    expect(state(w.db, w.arrive()).categoryId).toBe(w.fun);
    reorderRules(w.db, [b.id, a.id]);
    expect(listRules(w.db, { limit: 10 }).items.map((r) => r.id)).toEqual([
      b.id,
      a.id,
    ]);
    expect(state(w.db, w.arrive()).categoryId).toBe(w.food);
    for (const ids of [[a.id], [a.id, a.id], [a.id, b.id, "x"]])
      expect(() => reorderRules(w.db, ids)).toThrow(/exactly once/);
  });

  test("pages the list in order", () => {
    const w = world();
    const ids = [1, 2, 3].map(
      () => createRule(w.db, merchantIs("x", { reviewed: true })).id,
    );
    const first = listRules(w.db, { limit: 2 });
    const rest = listRules(w.db, { limit: 2, cursor: first.nextCursor! });
    expect([...first.items, ...rest.items].map((r) => r.id)).toEqual(ids);
    expect(rest.nextCursor).toBeNull();
  });

  test("delete can be undone", () => {
    const w = world();
    const rule = createRule(w.db, merchantIs("x", { reviewed: true }));
    const { batch } = deleteRule(w.db, rule.id);
    expect(listRules(w.db, { limit: 10 }).items).toHaveLength(0);
    undoBatch(w.db, batch);
    expect(listRules(w.db, { limit: 10 }).items).toHaveLength(1);
  });

  test("refuses a rule that names something missing", () => {
    const w = world();
    const none = "01990000-0000-7000-8000-000000000000";
    for (const actions of [{ categoryId: none }, { tags: [none] }])
      expect(() => createRule(w.db, merchantIs("x", actions))).toThrow(
        /no longer exists/,
      );
    expect(() =>
      createRule(w.db, {
        name: "x",
        conditions: { all: [{ field: "account", op: "eq", value: none }] },
        actions: { reviewed: true },
      }),
    ).toThrow(/account no longer exists/);
    expect(() =>
      createRule(w.db, { ...merchantIs("x", { reviewed: true }), name: " " }),
    ).toThrow(/name/);
  });

  test.each(["categories", "accounts", "tags"])(
    "switches a rule off when its %s row is gone, and says why",
    (table) => {
      const w = world();
      const tag = w.tag("work");
      const rule = createRule(w.db, {
        name: "x",
        conditions: {
          any: [{ field: "account", op: "eq", value: w.savings }],
        },
        actions: { categoryId: w.food, tags: [tag] },
      });
      const id = w.arrive({ account: w.savings });
      const gone = { categories: w.food, accounts: w.savings, tags: tag };
      w.db
        .prepare(`UPDATE ${table} SET deleted_at=datetime('now') WHERE id=?`)
        .run(gone[table as keyof typeof gone]);
      const shown = () => listRules(w.db, { limit: 1 }).items[0]!;
      expect(shown()).toMatchObject({ enabled: false });
      expect(shown().offReason).toMatch(/no longer exists/);
      // Reading wrote nothing. A sync stores it.
      const stored = () =>
        w.db.prepare("SELECT enabled FROM rules").pluck().get();
      expect(stored()).toBe(1);
      applyRules(w.db, [id]);
      expect(stored()).toBe(0);
      expect(() => updateRule(w.db, rule.id, { enabled: true })).toThrow(
        /no longer exists/,
      );
      updateRule(w.db, rule.id, {
        conditions: {
          all: [{ field: "direction", op: "eq", value: "out" }],
        },
        actions: { reviewed: true },
        enabled: true,
      });
      expect(shown()).toMatchObject({ enabled: true, offReason: null });
    },
  );
});

describe("protected rows are counted for each kind of value", () => {
  test.each([
    ["category", { categoryId: "fun" }, { categoryId: "food" }],
    ["merchant", { merchant: "Mine" }, { merchant: "Cafe" }],
    ["note", { notes: "mine" }, { note: "coffee" }],
    ["excluded", { excluded: false }, { excluded: true }],
    ["reviewed", { reviewed: false }, { reviewed: true }],
    ["type", { type: "regular" }, { type: "transfer" }],
  ] as const)("%s", (_, choice, action) => {
    const w = world();
    const id = w.arrive();
    const named = (v: object) =>
      Object.fromEntries(
        Object.entries(v).map(([k, x]) => [
          k,
          x === "fun" ? w.fun : x === "food" ? w.food : x,
        ]),
      );
    patchTransaction(w.db, id, named(choice));
    createRule(w.db, {
      name: "x",
      conditions: {
        all: [{ field: "description", op: "contains", value: "cafe" }],
      },
      actions: named(action),
    });
    expect(previewRules(w.db)).toMatchObject({ count: 0, protectedCount: 1 });
  });

  test("a choice that already agrees with the rule is not held back", () => {
    const w = world();
    const id = w.arrive();
    patchTransaction(w.db, id, {
      categoryId: w.moved,
      merchant: "Cafe",
      notes: "coffee",
      excluded: true,
      reviewed: true,
      type: "transfer",
    });
    createRule(w.db, {
      ...allActions(w, []),
      actions: {
        categoryId: w.moved,
        merchant: "Cafe",
        note: "coffee",
        excluded: true,
        reviewed: true,
        type: "transfer",
      },
      conditions: {
        all: [{ field: "description", op: "contains", value: "cafe" }],
      },
    });
    expect(previewRules(w.db)).toMatchObject({ count: 0, protectedCount: 0 });
  });
});

describe("conditions on stored rows", () => {
  test("type is what the bank's facts say, not an earlier run's result", () => {
    const w = world();
    createRule(w.db, {
      name: "Card payments and pay are reviewed",
      conditions: {
        any: [
          { field: "type", op: "eq", value: "transfer" },
          { field: "type", op: "eq", value: "income" },
        ],
      },
      actions: { reviewed: true },
    });
    const card = w.arrive({
      plaidDetailed: "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT",
    });
    const pay = w.arrive({ amountCents: 5000, plaidPrimary: "INCOME" });
    const shop = w.arrive();
    expect([card, pay, shop].map((id) => state(w.db, id).reviewed)).toEqual([
      true,
      true,
      false,
    ]);
  });

  test("a renamed row with no kept bank name falls back to its description", () => {
    const w = world();
    const id = w.arrive();
    w.db
      .prepare(
        "UPDATE transactions SET merchant='Old', merchant_source='rule' WHERE id=?",
      )
      .run(id);
    w.db.prepare("UPDATE transactions SET bank_merchant=NULL").run();
    applyRules(w.db, [id]);
    expect(state(w.db, id).merchant).toBe("CARD CORNER CAFE");
  });
});

test("fixing only the actions of a switched-off rule clears the reason", () => {
  const w = world();
  const rule = createRule(w.db, merchantIs("x", { categoryId: w.food }));
  w.db
    .prepare("UPDATE categories SET deleted_at=datetime('now') WHERE id=?")
    .run(w.food);
  applyRules(w.db, []);
  updateRule(w.db, rule.id, { actions: { reviewed: true } });
  expect(listRules(w.db, { limit: 1 }).items[0]).toMatchObject({
    enabled: false,
    offReason: null,
  });
  expect(() => updateRule(w.db, "missing", { name: "y" })).toThrow(
    /does not exist/,
  );
});

describe("the bank's merchant name survives a new name", () => {
  const bankName = (db: Db, id: string) =>
    db
      .prepare("SELECT bank_merchant FROM transactions WHERE id=?")
      .pluck()
      .get(id);

  test("after applying to history, so applying again changes nothing", () => {
    const w = world();
    const id = w.arrive({ merchant: "SBUX #99" });
    createRule(w.db, {
      name: "Coffee",
      conditions: {
        all: [{ field: "merchant", op: "contains", value: "SBUX" }],
      },
      actions: { merchant: "Starbucks", categoryId: w.food },
    });
    const { batch } = applyHistory(w.db, previewRules(w.db).token);
    expect(bankName(w.db, id)).toBe("SBUX #99");
    expect(previewRules(w.db).count).toBe(0);
    applyHistory(w.db, previewRules(w.db).token);
    expect(state(w.db, id)).toMatchObject({
      merchant: "Starbucks",
      categoryId: w.food,
    });
    undoBatch(w.db, batch!);
    expect(state(w.db, id).merchant).toBe("SBUX #99");
    expect(getTransaction(w.db, id).merchantSource).toBe("provider");
  });

  test("after the user renames and then clears", () => {
    const w = world();
    const id = w.arrive({ merchant: "PEETS #12" });
    patchTransaction(w.db, id, { merchant: "My Peets" });
    const cleared = patchTransaction(w.db, id, { merchant: null });
    expect(state(w.db, id).merchant).toBe("PEETS #12");
    undoBatch(w.db, cleared.batch!);
    expect(state(w.db, id).merchant).toBe("My Peets");
    expect(getTransaction(w.db, id).merchantSource).toBe("user");
    patchTransaction(w.db, id, { merchant: null });
    expect(state(w.db, id).merchant).toBe("PEETS #12");
  });
});

test("a tag removal that cannot be undone stays wholly in place", () => {
  const w = world();
  const tag = w.tag("work");
  createRule(w.db, merchantIs("Corner Cafe", { tags: [tag] }));
  const id = w.arrive();
  const removed = patchTransaction(w.db, id, { tags: [] });
  patchTransaction(w.db, id, { tags: [tag] });
  const sources = () =>
    w.db
      .prepare(
        "SELECT tag_source FROM transaction_tags WHERE deleted_at IS NOT NULL",
      )
      .pluck()
      .all();
  const { skipped } = undoBatch(w.db, removed.batch!);
  expect(skipped.map((s) => s.field)).toEqual(["deleted_at"]);
  expect(sources()).toEqual(["removed"]);
});

test("tags already taken off before the upgrade count as removed", () => {
  const files = paths();
  const before = start(files, migrations().slice(0, 6));
  const one = (sql: string, ...args: unknown[]) =>
    before.db
      .prepare(sql + " RETURNING id")
      .pluck()
      .get(...args) as string;
  const account = one("INSERT INTO accounts(kind) VALUES('checking')");
  const id = one(
    "INSERT INTO transactions(account_id,date,amount_cents,merchant) VALUES(?,'2026-03-01',-1,'x')",
    account,
  );
  for (const [name, deleted] of [
    ["off", "2026-01-01"],
    ["on", null],
  ])
    before.db
      .prepare(
        "INSERT INTO transaction_tags(transaction_id,tag_id,deleted_at) VALUES(?,?,?)",
      )
      .run(id, one("INSERT INTO tags(name) VALUES(?)", name), deleted);
  before.close();
  const after = start(files);
  expect(
    after.db
      .prepare(
        "SELECT t.name, x.tag_source FROM transaction_tags x JOIN tags t ON t.id=x.tag_id ORDER BY t.name",
      )
      .raw()
      .all(),
  ).toEqual([
    ["off", "removed"],
    ["on", "user"],
  ]);
  after.close();
});

test("the preview shows the type the user sees, before and after", () => {
  const w = world();
  w.arrive();
  const rule = createRule(
    w.db,
    merchantIs("Corner Cafe", { type: "transfer" }),
  );
  const types = () => {
    const s = previewRules(w.db).sample[0]!;
    return [s.before.type, s.after.type];
  };
  expect(types()).toEqual(["regular", "transfer"]);
  applyHistory(w.db, previewRules(w.db).token);
  deleteRule(w.db, rule.id);
  expect(types()).toEqual(["transfer", "regular"]);
});

test("a draft's preview tells its own matches from older rules' changes", () => {
  const { db, food, fun, insert, tag } = world();
  const cafes = [insert(), insert(), insert()];
  insert({ merchant: "Garden Shop" });
  const rule = (value: string, actions: RuleDefinition["actions"]) => ({
    name: value,
    conditions: {
      all: [{ field: "merchant" as const, op: "contains" as const, value }],
    },
    actions,
  });
  createRule(db, rule("garden", { tags: [tag("home")] }));
  patchTransaction(db, cafes[0]!, { categoryId: fun });
  patchTransaction(db, cafes[1]!, { categoryId: food });
  const draft = rule("cafe", { categoryId: food });
  const preview = previewRules(db, draft);
  expect(preview).toMatchObject({
    count: 2,
    matchCount: 3,
    matchChanged: 1,
    matchHeld: 1,
    protectedCount: 1,
  });
  // The ones that change come first, then its other matches, then the rest.
  expect(preview.sample.map((s) => [s.matched, s.id])).toEqual([
    [true, cafes[2]],
    [true, expect.any(String)],
    [true, expect.any(String)],
    [false, expect.any(String)],
  ]);
  expect(preview.heldSample).toMatchObject([
    { id: cafes[0], held: ["category"] },
  ]);

  // With nothing to do yet the matches still show.
  expect(previewRules(db, { ...draft, actions: {} })).toMatchObject({
    count: 1,
    matchCount: 3,
    matchChanged: 0,
    matchHeld: 0,
  });

  // Matches that stay as they are do not spoil the token.
  createRule(db, draft);
  expect(applyHistory(db, preview.token).count).toBe(2);
  expect(previewRules(db)).toMatchObject({ count: 0, matchCount: null });
});

test("each rule counts its matches, and those where its value stands", () => {
  const { db, food, fun, insert } = world();
  const ids = [insert(), insert(), insert()];
  const rule = (
    categoryId: string,
    rest: Partial<RuleDefinition> = {},
  ): RuleDefinition => ({
    name: "Cafe",
    conditions: {
      all: [{ field: "merchant", op: "contains", value: "cafe" }],
    },
    actions: { categoryId },
    ...rest,
  });
  const first = createRule(db, rule(food)).id;
  const off = createRule(db, rule(fun, { enabled: false })).id;
  expect(countRules(db).get(first)).toEqual({ matched: 3, applied: 0 });
  expect(countRules(db).has(off)).toBe(false);
  applyHistory(db, previewRules(db).token);
  patchTransaction(db, ids[0]!, { categoryId: fun });
  expect(countRules(db).get(first)).toEqual({ matched: 3, applied: 2 });
  // The lower rule wins, so nothing is left of the first one.
  updateRule(db, off, { enabled: true });
  applyHistory(db, previewRules(db).token);
  expect(countRules(db).get(first)).toEqual({ matched: 3, applied: 0 });
  expect(countRules(db).get(off)).toEqual({ matched: 3, applied: 3 });
});

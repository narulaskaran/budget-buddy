// Typing only what a change can affect must give what typing everything gives.
// Long random runs: LEDGER_SEEDS=5000 pnpm exec vitest run incremental
import { randomUUIDv7 } from "node:crypto";
import assert from "node:assert/strict";
import { test } from "vitest";
import { forAllSeeds, type Random } from "../../domain/test/random.ts";
import { edit, undo } from "../src/audit.ts";
import type { Db } from "../src/database.ts";
import { replaceSplits } from "../src/splits.ts";
import { retype } from "../src/typing.ts";
import { withDb } from "./helpers.ts";
import { insert, matchesDomain, snapshot } from "./ledger-helpers.ts";

const SEEDS = Number(process.env.LEDGER_SEEDS ?? 30);
const SEED_FROM = Number(process.env.LEDGER_SEED_FROM ?? 1);

/**
 * How dates are drawn. "dense" piles everything into a few days, so pairs and
 * refunds chain and tie. "sparse" spreads over two years, so there are gaps the
 * 5 and 90 day windows cannot cross. "edges" lands on those limits. "chains" is
 * one busy merchant on one account over a year, with many small refunds, so that
 * one change can move who gets what for months afterwards. "transfers" is one
 * amount moving back and forth for three months, so that pairs run in chains and
 * straddle the 30-day pairing cut-off.
 */
type Shape = "dense" | "sparse" | "edges" | "chains" | "transfers";

const dayText = (day: number) =>
  new Date(Date.UTC(2025, 0, 1) + day * 86400000).toISOString().slice(0, 10);

function world(db: Db, r: Random) {
  const shape = r.pick<Shape>([
    "dense",
    "sparse",
    "edges",
    "chains",
    "transfers",
  ]);
  const transfers = shape === "transfers";
  const chains = shape === "chains";
  const date = () =>
    dayText(
      shape === "dense"
        ? r.int(0, 14)
        : chains
          ? r.int(0, 360)
          : transfers
            ? r.int(0, 90)
            : shape === "sparse"
              ? r.int(0, 700)
              : r.pick([0, 1, 5, 6, 10, 11, 90, 91, 95, 96, 180, 181]),
    );
  const amounts = chains
    ? [-5000, -3000, -2000, 1000, 1000, 2000, 3000]
    : transfers || r.chance(0.4)
      ? [-1000, 1000]
      : [-5000, -2500, -1000, 1000, 2500, 5000];
  const merchants =
    chains || r.chance(0.4)
      ? ["Maple Market"]
      : ["Maple Market", "maple market ", "Fern Outfitters", ""];
  const accounts = ["checking", "savings", "credit", "loan"].map((kind) => {
    const id = randomUUIDv7();
    insert(db, "accounts", { id, kind });
    return id;
  });
  const groups = [0, 1].map((n) => {
    const id = randomUUIDv7();
    insert(db, "category_groups", { id, name: "group", excluded: n });
    return id;
  });
  const categories = [groups[0]!, groups[0]!, groups[1]!].map((group_id) => {
    const id = randomUUIDv7();
    insert(db, "categories", { id, name: "category", group_id });
    return id;
  });
  const recurring = randomUUIDv7();
  insert(db, "recurrings", { id: recurring, name: "bill" });
  const category = () => r.pick([...categories, null, null]);
  const anyAccount = () =>
    chains && r.chance(0.95) ? accounts[0]! : r.pick(accounts);

  const plaid = () => {
    if (transfers && r.chance(0.8))
      return { plaid_primary: "TRANSFER_OUT", plaid_detailed: null };
    if (chains && r.chance(0.8))
      return { plaid_primary: null, plaid_detailed: null };
    const [primary, detailed] = r.pick<[string | null, string | null]>([
      [null, null],
      [null, null],
      [null, null],
      ["TRANSFER_IN", null],
      ["TRANSFER_OUT", null],
      ["INCOME", null],
      ["OTHER", "OTHER_OTHER"],
      ["GENERAL_MERCHANDISE", null],
      ["LOAN_PAYMENTS", "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT"],
    ]);
    return { plaid_primary: primary, plaid_detailed: detailed };
  };
  const source = () =>
    r.pick(["provider", "provider", "none", "user", "rule", "agent"]);
  const userType = () =>
    r.chance(0.08) ? r.pick(["regular", "transfer", "income"]) : null;

  const ids = (where = "1") =>
    db
      .prepare(`SELECT id FROM transactions WHERE ${where} ORDER BY id`)
      .pluck()
      .all() as string[];
  const some = (list: string[]) => (list.length ? r.pick(list) : undefined);
  const update = (table: string, id: string, values: Record<string, unknown>) =>
    db
      .prepare(
        `UPDATE ${table} SET ${Object.keys(values).map((k) => k + "=?")} WHERE id=?`,
      )
      .run(...Object.values(values), id);

  const add = (extra: Record<string, string | number | null> = {}) => {
    const id = randomUUIDv7();
    insert(db, "transactions", {
      id,
      account_id: anyAccount(),
      date: date(),
      amount_cents: r.pick(amounts),
      merchant: r.pick(merchants),
      pending: Number(r.chance(0.2)),
      category_id: category(),
      category_source: source(),
      ...plaid(),
      user_type: userType(),
      rule_type: r.chance(0.03) ? r.pick(["regular", "transfer"]) : null,
      excluded: Number(r.chance(0.05)),
      spread_months: r.chance(0.08) ? r.pick([3, 6, 12]) : 1,
      ...extra,
    });
    return id;
  };

  const batches: string[] = [];
  const change = (table: string, id: string, field: string, value: unknown) =>
    batches.push(
      edit(db, { actor: "user" }, [
        {
          entity: table,
          rowId: id,
          field,
          value: value as string | number | null,
        },
      ]),
    );

  /** One random change. Returns a name for failure messages. */
  const step = (): string => {
    const id = some(ids());
    if (!id || r.chance(0.3)) {
      add();
      return "add";
    }
    const t = db
      .prepare("SELECT * FROM transactions WHERE id=?")
      .get(id) as Record<string, any>;
    const kind = r.pick([
      "amount",
      "date",
      "merchant",
      "account",
      "category",
      "plaid",
      "type",
      "rule",
      "excluded",
      "pending",
      "spread",
      "delete",
      "delete",
      "void",
      "post",
      "split",
      "split",
      "stale",
      "match",
      "match",
      "skip",
      "category-excluded",
      "group-excluded",
      "category-group",
      "account-kind",
      "link",
      "unlink",
      "undo",
      "undo",
      "audited",
      "hard-delete",
      "reviewed",
    ]);
    switch (kind) {
      case "amount":
        update("transactions", id, { amount_cents: r.pick(amounts) });
        break;
      case "date":
        update("transactions", id, { date: date() });
        break;
      case "merchant":
        update("transactions", id, { merchant: r.pick(merchants) });
        break;
      case "account":
        update("transactions", id, { account_id: anyAccount() });
        break;
      case "category":
        update("transactions", id, {
          category_id: category(),
          category_source: source(),
        });
        break;
      case "plaid":
        update("transactions", id, plaid());
        break;
      case "type":
        update("transactions", id, {
          user_type: r.pick([null, "regular", "transfer", "income"]),
        });
        break;
      case "rule":
        update("transactions", id, {
          rule_type: r.pick([null, "regular", "transfer"]),
        });
        break;
      case "excluded":
        update("transactions", id, { excluded: 1 - t.excluded });
        break;
      case "pending":
        update("transactions", id, { pending: 1 - t.pending });
        break;
      case "spread":
        update("transactions", id, { spread_months: r.pick([1, 3, 12]) });
        break;
      case "delete":
        update("transactions", id, {
          deleted_at: t.deleted_at ? null : "2026-01-01",
        });
        break;
      case "void":
        update("transactions", id, { voided: 1 - t.voided });
        break;
      case "post": {
        const pending = some(ids("pending=1"));
        if (pending && r.chance(0.6))
          add({ pending: 0, pending_transaction_id: pending });
        else
          update("transactions", id, {
            pending_transaction_id: pending === id ? null : (pending ?? null),
          });
        break;
      }
      case "split": {
        const first = r.int(-6000, 6000);
        const parts = r.chance(0.2)
          ? []
          : [first, t.amount_cents - first].map((amountCents) => ({
              id: randomUUIDv7(),
              transactionId: id,
              categoryId: category(),
              amountCents,
              excluded: r.chance(0.2),
            }));
        if (parts.length) batches.push(replaceSplits(db, id, parts));
        else
          db.prepare(
            "UPDATE transaction_splits SET deleted_at='2026-01-01' WHERE transaction_id=?",
          ).run(id);
        break;
      }
      case "stale": {
        // As after a bank amount change: parts that no longer add up.
        const part = some(
          db
            .prepare(
              "SELECT id FROM transaction_splits WHERE deleted_at IS NULL ORDER BY id",
            )
            .pluck()
            .all() as string[],
        );
        if (part)
          update("transaction_splits", part, {
            amount_cents: r.pick(amounts),
            flagged: Number(r.chance(0.5)),
            category_id: category(),
          });
        break;
      }
      case "match": {
        const occurrence = some(
          db
            .prepare(
              "SELECT id FROM recurring_occurrences WHERE deleted_at IS NULL ORDER BY id",
            )
            .pluck()
            .all() as string[],
        );
        const free = some(
          ids(
            "id NOT IN (SELECT matched_transaction_id FROM recurring_occurrences WHERE matched_transaction_id IS NOT NULL AND deleted_at IS NULL)",
          ),
        );
        if (occurrence && r.chance(0.4))
          update("recurring_occurrences", occurrence, {
            matched_transaction_id: r.chance(0.5) ? null : (free ?? null),
          });
        else if (free)
          insert(db, "recurring_occurrences", {
            recurring_id: recurring,
            due_date: date(),
            amount_cents: -1000,
            matched_transaction_id: free,
          });
        break;
      }
      case "skip": {
        const rows = db
          .prepare("SELECT id,status FROM recurring_occurrences ORDER BY id")
          .all() as { id: string; status: string }[];
        if (rows.length) {
          const row = r.pick(rows);
          if (r.chance(0.3))
            db.prepare("DELETE FROM recurring_occurrences WHERE id=?").run(
              row.id,
            );
          else
            update("recurring_occurrences", row.id, {
              status: row.status === "skipped" ? "matched" : "skipped",
            });
        }
        break;
      }
      case "category-excluded":
        db.prepare("UPDATE categories SET excluded=1-excluded WHERE id=?").run(
          r.pick(categories),
        );
        break;
      case "group-excluded":
        db.prepare(
          "UPDATE category_groups SET excluded=1-excluded WHERE id=?",
        ).run(r.pick(groups));
        break;
      case "category-group":
        update("categories", r.pick(categories), { group_id: r.pick(groups) });
        break;
      case "account-kind":
        update("accounts", r.pick(accounts), {
          kind: r.pick(["checking", "loan"]),
          currency: r.pick(["USD", "USD", "CAD"]),
        });
        break;
      case "link": {
        const other = some(ids());
        if (!other || other === id) break;
        const taken = db
          .prepare(
            "SELECT 1 FROM transfer_pairs WHERE deleted_at IS NULL AND (out_id IN (?,?) OR in_id IN (?,?))",
          )
          .get(id, other, id, other);
        if (!taken)
          batches.push(
            edit(db, { actor: "user" }, [
              {
                entity: "transfer_pairs",
                rowId: randomUUIDv7(),
                create: { out_id: id, in_id: other },
              },
            ]),
          );
        break;
      }
      case "unlink": {
        const pair = some(
          db
            .prepare(
              "SELECT id FROM transfer_pairs WHERE deleted_at IS NULL ORDER BY derived,id LIMIT 3",
            )
            .pluck()
            .all() as string[],
        );
        if (pair) update("transfer_pairs", pair, { deleted_at: "2026-01-01" });
        break;
      }
      case "undo":
        if (batches.length) {
          const [batch] = batches.splice(r.int(0, batches.length - 1), 1);
          batches.push(undo(db, { actor: "user" }, batch!).batch);
        }
        break;
      case "audited": {
        const [field, value] = r.pick<[string, string | number | null]>([
          ["category_id", category()],
          ["excluded", 1 - t.excluded],
          ["merchant", r.pick(merchants)],
          ["user_type", "regular"],
        ]);
        change("transactions", id, field, value);
        break;
      }
      case "hard-delete": {
        const free = !db
          .prepare(
            `SELECT 1 FROM transactions WHERE (pending_transaction_id=@id OR refund_of=@id)
 UNION SELECT 1 FROM transfer_pairs WHERE out_id=@id OR in_id=@id
 UNION SELECT 1 FROM transaction_splits WHERE transaction_id=@id
 UNION SELECT 1 FROM recurring_occurrences WHERE matched_transaction_id=@id
 UNION SELECT 1 FROM audit_log WHERE row_id=@id`,
          )
          .get({ id });
        if (free) db.prepare("DELETE FROM transactions WHERE id=?").run(id);
        break;
      }
      case "reviewed":
        update("transactions", id, { reviewed: 1 - t.reviewed });
        break;
    }
    return kind;
  };

  return { add, step, shape };
}

/** A full run finds nothing left to write, and the domain agrees. */
function sameAsScratch(db: Db, why: string) {
  const before = snapshot(db);
  const manual = db
    .prepare(
      "SELECT 1 FROM transfer_pairs WHERE deleted_at IS NULL AND derived=0",
    )
    .get();
  const full = retype(db, { full: true });
  assert.deepEqual(snapshot(db), before, why);
  assert.equal(full.written, 0, why);
  // The domain has no notion of a pair a person linked.
  if (!manual) matchesDomain(db);
}

test(
  "typing changes gives the same result as typing everything",
  async () => {
    const seeds: { seed: number; r: Random }[] = [];
    forAllSeeds(
      (r) => {
        seeds.push({ seed: SEED_FROM + seeds.length, r });
      },
      SEEDS,
      SEED_FROM,
    );
    for (const { seed, r } of seeds) {
      try {
        withDb((db) => randomRun(db, r));
      } catch (error) {
        throw new Error(`seed ${seed}: ${(error as Error).message}`, {
          cause: error,
        });
      }
      // SQLite's memory is only released between turns of the event loop.
      await new Promise(setImmediate);
      if (process.env.LEDGER_MEMORY && seed % 100 === 0)
        process.stdout.write(
          `seed ${seed}: rss ${process.memoryUsage().rss >> 20} MB\n`,
        );
    }
  },
  30_000 + SEEDS * 1_000,
);

function randomRun(db: Db, r: Random) {
  const w = world(db, r);
  const history: string[] = [];
  for (let i = r.int(5, w.shape === "chains" ? 80 : 40); i > 0; i -= 1) w.add();
  retype(db);
  for (let round = 0; round < 25; round += 1) {
    // Often one change, sometimes several queued together.
    for (let n = r.chance(0.7) ? 1 : r.int(2, 8); n > 0; n -= 1)
      history.push(w.step());
    const before = snapshot(db);
    const result = retype(db);
    assert.equal(result.full, false);
    const why = `${w.shape} after ${history.slice(-10).join(" ")}`;
    onlyChangedRowsWritten(before, snapshot(db), why);
    sameAsScratch(db, why);
    assert.deepEqual(retype(db), { full: false, written: 0 });
  }
}

function onlyChangedRowsWritten(
  before: ReturnType<typeof snapshot>,
  after: ReturnType<typeof snapshot>,
  why: string,
) {
  const old = new Map(before.rows.map((row) => [row.id, row]));
  for (const row of after.rows) {
    const { sync_seq: was, ...had } = old.get(row.id)!;
    const { sync_seq: now, ...has } = row;
    if (now !== was) assert.notDeepEqual(has, had, "rewrote a row " + why);
    else assert.deepEqual(has, had, why);
  }
}

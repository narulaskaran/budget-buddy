// The demo household: its own database, filled by the mock bank through the
// real sync, then tidied through the same functions a person's clicks use.
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { mockBank, type Connector } from "@budget-buddy/connectors";
import { readMonthSummary, setBudget } from "@budget-buddy/db/budgets";
import { createStarter } from "@budget-buddy/db/dashboards";
import type { Db } from "@budget-buddy/db/database";
import { listRecurrings, updateRecurring } from "@budget-buddy/db/recurring";
import { answerReview, listReview } from "@budget-buddy/db/review";
import { categoryForPlaid } from "@budget-buddy/db/starter";
import { start } from "@budget-buddy/db/storage";
import { applyHistory, createRule, previewRules } from "@budget-buddy/db/rules";
import { createTag } from "@budget-buddy/db/tags";
import { patchTransaction, setSplits } from "@budget-buddy/db/transactions";
import { addMonths, monthOf } from "@budget-buddy/domain";
import { createSync } from "./sync.ts";

const SEED = 7;
/** Rows left waiting in the review queue. */
const TO_REVIEW = 4;

interface Meta {
  seed: number;
  /** The day the demo bank was linked. */
  linked: string;
  connectionId: string;
  /** The latest day the bank has been asked about. */
  seen: string;
}

const metaPath = (dir: string) => join(dir, "demo.json");
function saveMeta(dir: string, meta: Meta) {
  writeFileSync(metaPath(dir) + ".new", JSON.stringify(meta) + "\n");
  renameSync(metaPath(dir) + ".new", metaPath(dir));
}

export const demoPaths = (dir: string) => ({
  file: join(dir, "demo.db"),
  backups: join(dir, "backups"),
});

/** The mock bank as it stands on whatever day it is asked. */
function liveBank(dir: string, meta: Meta, today: () => string): Connector {
  let day = "";
  let connector: Connector;
  const current = () => {
    // A clock set back must not shorten the bank's history: the stored cursor
    // would then point past its end.
    const now = today() > meta.seen ? today() : meta.seen;
    if (now !== day) {
      if (now > meta.seen) {
        meta.seen = now;
        saveMeta(dir, meta);
      }
      const { seed, linked } = meta;
      connector = mockBank({ today: now, linked, seed }).connector;
      day = now;
    }
    return connector;
  };
  return new Proxy({} as Connector, {
    get:
      (_, name: keyof Connector) =>
      (...args: unknown[]) =>
        (current()[name] as (...a: unknown[]) => unknown)(...args),
  });
}

async function connect(dir: string, meta: Meta, today: () => string) {
  const connector = liveBank(dir, meta, today);
  const { publicToken } = mockBank({
    today: meta.linked,
    seed: meta.seed,
  }).completeLink();
  const { accessToken } = await connector.exchange(
    publicToken,
    new AbortController().signal,
  );
  return { connector, token: accessToken };
}

/** Opens the demo database in `dir`, building it first if there is none. */
export async function openDemo(
  dir: string,
  today: () => string,
  log?: (line: string) => void,
) {
  sweep(dir);
  if (!existsSync(metaPath(dir))) await buildDemo(dir, today());
  const meta = JSON.parse(readFileSync(metaPath(dir), "utf8")) as Meta;
  const store = start(demoPaths(dir));
  const sync = createSync({ db: store.db, file: store.db.name, today, log });
  try {
    sync.register(meta.connectionId, await connect(dir, meta, today));
    // Catch up on the days since the last run before anyone looks.
    await sync.sync(meta.connectionId);
    return { store, sync };
  } catch (error) {
    await sync.stop();
    store.close();
    throw error;
  }
}

const building = (dir: string) => dir + ".building-";
/** Removes what a killed build left beside `dir`. */
function sweep(dir: string) {
  const parent = dirname(dir);
  if (!existsSync(parent)) return;
  for (const name of readdirSync(parent))
    if (name.startsWith(basename(building(dir))))
      rmSync(join(parent, name), { recursive: true, force: true });
}

/**
 * Writes a finished household into `dir`. It is built beside it and renamed in
 * one step, so a killed build leaves nothing half made.
 */
export async function buildDemo(dir: string, linked: string) {
  mkdirSync(dirname(dir), { recursive: true });
  sweep(dir);
  const temp = building(dir) + randomUUID();
  const store = start(demoPaths(temp));
  try {
    const connectionId = store.db
      .prepare(
        "INSERT INTO connections(environment,name) VALUES('mock','Demo Bank') RETURNING id",
      )
      .pluck()
      .get() as string;
    const meta: Meta = { seed: SEED, linked, connectionId, seen: linked };
    const today = () => linked;
    const sync = createSync({
      db: store.db,
      file: store.db.name,
      today,
      worker: false,
    });
    sync.register(connectionId, await connect(temp, meta, today));
    const [report] = await sync.sync(connectionId);
    await sync.stop();
    if (!report?.ok) throw Error("Demo data failed: " + report?.error);
    furnish(store.db, linked);
    saveMeta(temp, meta);
  } catch (error) {
    store.close();
    rmSync(temp, { recursive: true, force: true });
    throw error;
  }
  store.close();
  // Without its demo.json a folder here is not a household; replace it.
  if (!existsSync(metaPath(dir))) rmSync(dir, { recursive: true, force: true });
  renameSync(temp, dir);
}

/** What the household has done with its money since linking the bank. */
function furnish(db: Db, today: string) {
  // Categories and confirmed bills already come from sync's afterSync step.
  rules(db);
  tidyReview(db, today);
  markRows(db, today);
  budget(db, today);
  createStarter(db, today);
}

/** Three rules, one of them off, with their results in place. */
function rules(db: Db) {
  createRule(db, {
    name: "Small things at the station",
    conditions: {
      all: [
        { field: "merchant", op: "startsWith", value: "Station" },
        { field: "amount", op: "between", value: { maxCents: 20_00 } },
      ],
    },
    actions: { categoryId: categoryForPlaid(db, "FOOD_AND_DRINK_RESTAURANT")! },
  });
  createRule(db, {
    name: "Streaming is a subscription",
    conditions: {
      all: [{ field: "merchant", op: "contains", value: "Streaming" }],
    },
    actions: { tags: [createTag(db, "Subscription").id] },
  });
  createRule(db, {
    name: "Big payments get a second look",
    conditions: {
      all: [
        { field: "direction", op: "eq", value: "out" },
        { field: "amount", op: "between", value: { minCents: 500_00 } },
        { field: "type", op: "eq", value: "regular" },
      ],
    },
    actions: { tags: [createTag(db, "Big one").id] },
    enabled: false,
  });
  applyHistory(db, previewRules(db).token);
}

/**
 * Leaves a few rows to review. The roommate's share of the rent is answered: it
 * counts against the rent.
 */
function tidyReview(db: Db, today: string) {
  const rent = categoryForPlaid(db, "RENT_AND_UTILITIES_RENT");
  const waiting = listReview(db, { limit: 500 }).items;
  const shares = waiting.filter((row) => row.merchant === "Roommate");
  const others = waiting.filter((row) => row.merchant !== "Roommate");
  for (const row of shares)
    answerReview(db, row.id, { choice: "spending", categoryId: rent });
  // Half the rent comes back each month, so it isn't money saved elsewhere.
  const bill = listRecurrings(db, { limit: 100 }, today).items.find(
    (b) => b.categoryId === rent && b.decision === "confirmed",
  );
  if (bill && shares[0])
    updateRecurring(
      db,
      bill.id,
      { expectedCreditCents: shares[0].amountCents },
      today,
    );
  for (const row of others.slice(TO_REVIEW))
    answerReview(db, row.id, { choice: "spending" });
}

/** One split, one spread over months and one left out of the totals. */
function markRows(db: Db, today: string) {
  const latest = (merchants: string[], order = "date DESC") =>
    db
      .prepare(
        `SELECT id, amount_cents AS cents FROM transactions
         WHERE deleted_at IS NULL AND pending=0 AND needs_review=0
         AND date>=? AND date<=? AND amount_cents<0
         AND merchant IN (SELECT value FROM json_each(?))
         ORDER BY ${order}, id LIMIT 1`,
      )
      .get(
        `${addMonths(monthOf(today), -6)}-01`,
        today,
        JSON.stringify(merchants),
      ) as { id: string; cents: number } | undefined;

  const basket = latest(["Warehouse Club"]);
  if (basket) {
    const food = Math.round(basket.cents * 0.6);
    setSplits(db, basket.id, [
      {
        categoryId: categoryForPlaid(db, "FOOD_AND_DRINK_GROCERIES"),
        amountCents: food,
      },
      {
        categoryId: categoryForPlaid(db, "GENERAL_MERCHANDISE_SUPERSTORES"),
        amountCents: basket.cents - food,
      },
    ]);
  }
  const big = latest(
    ["Airline Tickets", "Lakeside Cabins", "Electronics Store"],
    "amount_cents",
  );
  if (big) patchTransaction(db, big.id, { spreadMonths: 6 });
  const repaid = latest(["Taco Counter"]);
  if (repaid)
    patchTransaction(db, repaid.id, {
      excluded: true,
      notes: "Paid back in cash",
    });
}

/**
 * Budgets fitted to the month on screen: one over, one nearly used and the
 * rest comfortable.
 */
function budget(db: Db, today: string) {
  const month = monthOf(today);
  const spentIn = (of: string) =>
    new Map(
      readMonthSummary(db, of, today).categories.map((row) => [
        row.categoryId,
        Math.max(0, row.netSpendCents),
      ]),
    );
  const now = spentIn(month);
  const before = [1, 2, 3].map((n) => spentIn(addMonths(month, -n)));
  const usual = (id: string) =>
    before.reduce((sum, of) => sum + (of.get(id) ?? 0), 0) / before.length;
  // Everyday spending, where going over is believable: the first two with
  // something spent this month are the one over and the one nearly there.
  const [over, near] = [
    "FOOD_AND_DRINK_RESTAURANT",
    "FOOD_AND_DRINK_GROCERIES",
    "FOOD_AND_DRINK_COFFEE",
    "GENERAL_MERCHANDISE_SUPERSTORES",
    "TRANSPORTATION_PUBLIC_TRANSIT",
  ]
    .map((key) => categoryForPlaid(db, key)!)
    .filter((id) => (now.get(id) ?? 0) >= 10_00);
  for (const [id, spent] of now) {
    let cents = Math.ceil((Math.max(usual(id), spent) * 1.3) / 10_00) * 10_00;
    if (id === over) cents = Math.floor((spent * 0.85) / 5_00) * 5_00;
    if (id === near) cents = Math.ceil(spent / 0.93 / 1_00) * 1_00;
    if (cents > 0)
      setBudget(db, id, {
        month: addMonths(month, -12),
        amountCents: cents,
        scope: "from-now-on",
      });
  }
}

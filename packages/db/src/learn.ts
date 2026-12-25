// Learning from the person's own types and categories: trains the classifier,
// keeps its guess for every row nobody has looked at, and files those rows under
// the category it finds likely. Nothing here touches what a person, a rule or an
// agent chose. A guess about the type is only ever offered: it moves no total.
// Categories are learned and guessed within a type, so that a guess is always a
// pair that goes together.
import {
  classify,
  trainClassifier,
  type Example,
  type Guess,
  type TransactionType,
} from "@budget-buddy/domain";
import { categoryTypes, fits } from "./category-types.ts";
import { write, type Db } from "./database.ts";
import { STARTED } from "./filters.ts";
import {
  loadLabels,
  seedCategories,
  TYPES,
  type CategoryLabel,
} from "./labels.ts";
import { seedLabels, type Seed } from "./seeds.ts";
import { retype } from "./typing.ts";

/** Below this, a row stays where the bank's category puts it. */
export const FILE_AT = 0.5;

export type Learning = {
  on: boolean;
  learnedAt: string | null;
  typeLabels: number;
  categoryLabels: number;
  /** Rows it filled in or filed that wait for a person. */
  unconfirmed: number;
};

export function readLearning(db: Db): Learning {
  const row = db
    .prepare(
      `SELECT enabled "on", learned_at learnedAt, type_labels typeLabels,
 category_labels categoryLabels FROM classifier`,
    )
    .get() as
    (Omit<Learning, "on" | "unconfirmed"> & { on: number }) | undefined;
  return {
    learnedAt: row?.learnedAt ?? null,
    typeLabels: row?.typeLabels ?? 0,
    categoryLabels: row?.categoryLabels ?? 0,
    on: row?.on === 1,
    unconfirmed: db
      .prepare(
        `SELECT count(*) FROM guesses g JOIN transactions t ON t.id=g.transaction_id
 WHERE ${STARTED}`,
      )
      .pluck()
      .get() as number,
  };
}

/** Takes effect the next time `learn` runs. */
export function setLearning(db: Db, on: boolean): Learning {
  db.prepare(
    `INSERT INTO classifier(id,enabled) VALUES(1,?)
 ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled, seq=NULL`,
  ).run(Number(on));
  return readLearning(db);
}

const clock = (db: Db) =>
  db.prepare("SELECT seq FROM sync_clock").pluck().get() as number;

/** Whether anything has changed since it last learned. */
export function shouldLearn(db: Db): boolean {
  const row = db.prepare("SELECT enabled, seq FROM classifier").get() as
    { enabled: number; seq: number | null } | undefined;
  if (!row) return false;
  return row.enabled ? row.seq !== clock(db) : row.seq === null;
}

/** Seeds that name a transaction and category this database has. */
export function importSeeds(db: Db, seeds: readonly Seed[]): number {
  return write(db, () => {
    const add = db.prepare(
      `INSERT INTO guess_seeds(transaction_id,type,type_confidence,category_id,category_confidence)
 SELECT t.id,@type,@typeConfidence,c.id,@categoryConfidence
 FROM transactions t JOIN categories c ON c.id=@categoryId WHERE t.id=@id
 ON CONFLICT(transaction_id) DO UPDATE SET type=excluded.type,
 type_confidence=excluded.type_confidence, category_id=excluded.category_id,
 category_confidence=excluded.category_confidence`,
    );
    let added = 0;
    for (const seed of seeds) added += add.run(seed).changes;
    db.prepare("UPDATE classifier SET seq=NULL").run();
    return added;
  });
}

type Stored = Omit<Seed, "categoryId"> & { categoryId: string | null };

/**
 * One classifier for spending and one for income. Each only knows its own
 * categories. A transfer needs none, so nothing guesses one.
 */
export function trainCategories(
  labels: readonly CategoryLabel[],
  live: ReadonlyMap<string, TransactionType>,
): (example: Example, type: TransactionType) => Guess[] {
  const models = new Map(
    (["regular", "income"] as const).flatMap((type) => {
      const choices = [...live.keys()].filter((id) => live.get(id) === type);
      const own = labels.filter((label) => label.type === type);
      return choices.length
        ? [[type, trainClassifier(own, choices)] as const]
        : [];
    }),
  );
  return (example, type) => {
    const model = type === "transfer" ? undefined : models.get(type);
    return model ? classify(model, example) : [];
  };
}

const SELECT = `SELECT transaction_id id, type, type_confidence typeConfidence,
 category_id categoryId, category_confidence categoryConfidence`;

/**
 * False if something else was written meanwhile: nothing is stored then, and the
 * caller tries again. Training happens before the lock is taken, so that nobody
 * waits for it.
 */
export function learn(db: Db, now = new Date()): boolean {
  const { on } = readLearning(db);
  const read = db.transaction(() => ({
    seq: clock(db),
    labels: loadLabels(db),
    seeds: db.prepare(`${SELECT} FROM guess_seeds`).all() as Seed[],
    allowed: new Map(seedCategories(db).map((c) => [c.id, c.type])),
    kinds: categoryTypes(db),
    live: db
      .prepare("SELECT id FROM categories WHERE deleted_at IS NULL")
      .pluck()
      .all() as string[],
  }))();
  const { labels, kinds } = read;
  const found = new Map<string, Stored>();
  if (on && read.live.length) {
    const seeded = seedLabels(read.seeds, labels, read.allowed);
    const types = trainClassifier([...seeded.types, ...labels.types], TYPES);
    const categoriesFor = trainCategories(
      [...seeded.categories, ...labels.categories],
      new Map(read.live.map((id) => [id, kinds.get(id)!])),
    );
    const round = (p: number) => Math.round(p * 1000) / 1000;
    for (const row of labels.open) {
      const type = classify(types, { ...row, hint: row.typeHint })[0]!;
      const kind = type.answer as TransactionType;
      const category = categoriesFor(
        { ...row, hint: row.categoryHint },
        kind,
      )[0];
      found.set(row.id, {
        id: row.id,
        type: kind,
        typeConfidence: round(type.confidence),
        categoryId: category?.answer ?? null,
        categoryConfidence: round(category?.confidence ?? 0),
      });
    }
  }

  return write(db, () => {
    if (clock(db) !== read.seq || readLearning(db).on !== on) return false;
    const drop = db.prepare("DELETE FROM guesses WHERE transaction_id=?");
    const put = db.prepare(
      `INSERT INTO guesses(transaction_id,type,type_confidence,category_id,category_confidence)
 VALUES(@id,@type,@typeConfidence,@categoryId,@categoryConfidence)
 ON CONFLICT(transaction_id) DO UPDATE SET type=excluded.type,
 type_confidence=excluded.type_confidence, category_id=excluded.category_id,
 category_confidence=excluded.category_confidence`,
    );
    const before = new Map(
      (db.prepare(`${SELECT} FROM guesses`).all() as Stored[]).map((g) => [
        g.id,
        g,
      ]),
    );
    for (const id of before.keys()) if (!found.has(id)) drop.run(id);
    for (const [id, guess] of found) {
      const old = before.get(id);
      if (
        old?.type !== guess.type ||
        old.typeConfidence !== guess.typeConfidence ||
        old.categoryId !== guess.categoryId ||
        old.categoryConfidence !== guess.categoryConfidence
      )
        put.run(guess);
    }
    const file = db.prepare(
      `UPDATE transactions SET category_id=?, category_source=?
 WHERE id=? AND category_source IN ('provider','none')`,
    );
    for (const row of labels.open) {
      const guess = found.get(row.id);
      // Filed only as what it counts as now. If that is in doubt, the pair is
      // offered, and until then the bank's category stands where it fits.
      const wanted = !guess
        ? row.categoryHint
        : guess.type === row.type &&
            guess.categoryId &&
            guess.categoryConfidence >= FILE_AT
          ? guess.categoryId
          : fits(kinds, row.categoryHint, row.type)
            ? row.categoryHint
            : null;
      if (wanted !== row.categoryId)
        file.run(wanted, wanted ? "provider" : "none", row.id);
    }
    retype(db);
    db.prepare(
      `UPDATE classifier SET seq=?, learned_at=?, type_labels=?, category_labels=?`,
    ).run(
      clock(db),
      now.toISOString(),
      labels.types.length,
      labels.categories.length,
    );
    return true;
  });
}

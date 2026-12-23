// Venmo payments, as its emails tell of them, and the bank lines they are. The
// bank only ever says "Venmo". What is learned here is kept as the bank's own
// facts are: the row's bank name becomes "Venmo · Alex" and `bank_note` says
// what for. A name or note the user gave is never touched, and rules, search
// and bills read these like any other bank fact.
//
// A transfer from Venmo to the bank is split into the payments it is made of,
// each on its own day, so that money paid back lowers what it was paid back for.
import { randomUUIDv7 } from "node:crypto";
import {
  couldBe,
  madeOf,
  matchVenmo,
  noteCategory,
  noteKey,
  noteNames,
  type Split,
  type VenmoLine,
  type VenmoPayment,
} from "@budget-buddy/domain";
import { afterSync } from "./after-sync.ts";
import { durable, write, type Db } from "./database.ts";
import { VISIBLE } from "./filters.ts";
import { seal, unseal, verifyKey } from "./secrets.ts";
import { replaceSplits } from "./split-store.ts";
import { loadProviderCategories, resolveProviderCategory } from "./starter.ts";

export class PaymentError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// The mailbox.

/** What reaches the mailbox. Never leaves the server. */
export type MailKeys = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};
export type Mailbox = {
  address: string;
  connectedAt: string;
  checkedAt: string | null;
  readTo: number | null;
  unsigned: number;
  error: string | null;
  signInAgain: boolean;
};
const ROW = "mailbox:1";

export function mailKeys(db: Db, key: Buffer) {
  verifyKey(db, key);
  return {
    /** Another address starts again from the beginning; the same one goes on. */
    save(address: string, keys: MailKeys) {
      durable(db, () => {
        db.prepare(
          `INSERT INTO mailbox(id,address,ciphertext,connected_at) VALUES(1,?,?,?)
 ON CONFLICT(id) DO UPDATE SET ciphertext=excluded.ciphertext,
  connected_at=excluded.connected_at, error=NULL, sign_in_again=0,
  read_to=CASE WHEN address=excluded.address THEN read_to END,
  unsigned=CASE WHEN address=excluded.address THEN unsigned ELSE 0 END,
  address=excluded.address`,
        ).run(
          address,
          seal(key, ROW, JSON.stringify(keys)),
          new Date().toISOString(),
        );
      });
    },
    read(): MailKeys | null {
      const value = db.prepare("SELECT ciphertext FROM mailbox").pluck().get();
      return typeof value === "string"
        ? (JSON.parse(unseal(key, ROW, value)) as MailKeys)
        : null;
    },
    /** What was learned from the emails stays. */
    forget() {
      durable(db, () => {
        db.prepare("DELETE FROM mailbox").run();
      });
    },
  };
}

export function readMailbox(db: Db): Mailbox | null {
  const row = db
    .prepare(
      `SELECT address, connected_at AS connectedAt, checked_at AS checkedAt,
 read_to AS readTo, unsigned, error, sign_in_again AS signInAgain FROM mailbox`,
    )
    .get() as
    (Omit<Mailbox, "signInAgain"> & { signInAgain: number }) | undefined;
  return row ? { ...row, signInAgain: Boolean(row.signInAgain) } : null;
}

export function mailFailed(db: Db, error: string, signInAgain: boolean) {
  db.prepare("UPDATE mailbox SET error=?, sign_in_again=?").run(
    error,
    Number(signInAgain),
  );
}

// The payments.

export type NewPayment = {
  messageId: string;
  /** Venmo's id for it. */
  paymentId: string | null;
  kind: VenmoPayment["kind"];
  person: string | null;
  note: string | null;
  amountCents: number;
  from: VenmoPayment["from"];
  at: string;
  date: string;
};
export type MailRead = {
  payments: readonly NewPayment[];
  unsigned: number;
  readTo: number | null;
};

/** The day of the oldest Venmo line, which is as far back as emails help. */
export function firstVenmoLine(db: Db): string | null {
  return db
    .prepare(`SELECT min(t.date) FROM transactions t WHERE ${VENMO}`)
    .pluck()
    .get() as string | null;
}

/** The emails already read, of those given. */
export function knownMessages(db: Db, ids: readonly string[]): Set<string> {
  return new Set(
    db
      .prepare(
        "SELECT message_id FROM venmo_payments WHERE message_id IN (SELECT value FROM json_each(?))",
      )
      .pluck()
      .all(JSON.stringify(ids)) as string[],
  );
}

/** Saves what a round of emails said and names the bank lines it explains. */
export function savePayments(db: Db, read: MailRead, today: string) {
  return write(db, () => {
    const insert = db.prepare(
      `INSERT INTO venmo_payments(message_id,payment_id,kind,person,note,amount_cents,source,at,date)
 VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`,
    );
    let added = 0;
    for (const p of read.payments)
      added += insert.run(
        p.messageId,
        p.paymentId,
        p.kind,
        p.person,
        p.note,
        p.amountCents,
        p.from,
        p.at,
        p.date,
      ).changes;
    db.prepare(
      `UPDATE mailbox SET checked_at=?, error=NULL, sign_in_again=0,
 unsigned=unsigned+?, read_to=max(coalesce(read_to,0),coalesce(?,0))`,
    ).run(new Date().toISOString(), read.unsigned, read.readTo);
    if (added) afterSync(db, { transactionIds: [], merchants: [] }, today);
    return added;
  });
}

type Stored = VenmoPayment & {
  person: string | null;
  note: string | null;
  /** What the user picked for it. */
  categoryId: string | null;
};
type Match = {
  transactionId: string;
  paymentId: string | null;
  chosen: number;
  name: string | null;
  bankName: string | null;
  categoryId: string | null;
  filed: number;
};
type Named = {
  merchant: string;
  source: string;
  bankMerchant: string | null;
  description: string;
  bankNote: string | null;
};

const VENMO = `${VISIBLE} AND (t.description LIKE '%venmo%'
 OR t.merchant LIKE '%venmo%' OR t.bank_merchant LIKE '%venmo%')`;
const NAME = "Venmo";
/** Who set a category that stands for the whole line. */
const KEPT = new Set(["user", "agent"]);
const NOTE_PARTS = 10;

const storedPayments = (db: Db) =>
  db
    .prepare(
      `SELECT id, kind, person, note, amount_cents AS amountCents,
 source AS "from", at, date, category_id AS categoryId FROM venmo_payments ORDER BY at, id`,
    )
    .all() as Stored[];

const matches = (db: Db) =>
  db
    .prepare(
      `SELECT transaction_id AS transactionId, payment_id AS paymentId, chosen,
 name, bank_name AS bankName, category_id AS categoryId, filed FROM venmo_matches`,
    )
    .all() as Match[];

const said = (p: Stored) =>
  [p.person, p.note].filter(Boolean).join(": ") || NAME;

/** What a bank line that is this payment is called, and what it was for. */
function wording(payment: Stored, all: ReadonlyMap<string, Stored>) {
  if (payment.kind !== "cash-out")
    return {
      name: `${NAME} · ${payment.person ?? "someone"}`,
      note: payment.note || null,
    };
  const { received, spent, exact } = madeOf(payment, [...all.values()]);
  const from = received.map((id) => all.get(id)!);
  // One person's payment sent on whole is, at the bank, that person's payment.
  if (exact && from.length === 1 && !spent.length)
    return {
      name: `${NAME} · ${from[0]!.person ?? "someone"}`,
      note: from[0]!.note || null,
    };
  const more = from.length - NOTE_PARTS;
  return {
    name: `${NAME} · Cash out`,
    note: from.length
      ? from.slice(0, NOTE_PARTS).map(said).join(", ") +
        (more > 0 ? ` and ${more} more` : "")
      : null,
  };
}

const named = (db: Db, id: string) =>
  db
    .prepare(
      `SELECT merchant, merchant_source AS source, bank_merchant AS bankMerchant,
 description, bank_note AS bankNote FROM transactions WHERE id=?`,
    )
    .get(id) as Named;

const bankNameOf = (row: Named) =>
  row.source === "provider"
    ? row.merchant
    : (row.bankMerchant ?? (row.description || row.merchant));

/** Under a name the user or a rule gave, only the bank's name changes. */
function rename(
  db: Db,
  id: string,
  row: Named,
  name: string,
  note: string | null,
) {
  if (bankNameOf(row) === name && row.bankNote === note) return false;
  const column = row.source === "provider" ? "merchant" : "bank_merchant";
  db.prepare(`UPDATE transactions SET ${column}=?, bank_note=? WHERE id=?`).run(
    name,
    note,
    id,
  );
  return true;
}

/** Forgets a match and puts back what the bank said, unless it said it anew. */
function letGo(
  db: Db,
  match: Match,
  touch: (id: string, row: Named, name: string, note: null) => void,
) {
  const id = match.transactionId;
  db.prepare("DELETE FROM venmo_matches WHERE transaction_id=?").run(id);
  dropParts(db, id);
  if (match.name === null) return;
  const row = named(db, id);
  const current = bankNameOf(row);
  touch(
    id,
    row,
    current === match.name ? (match.bankName ?? NAME) : current,
    null,
  );
}

/**
 * Works out again which line is which payment, and names the lines. Runs with
 * every sync, before the rules. Running it again changes nothing.
 */
export function namePayments(db: Db): { ids: string[]; merchants: string[] } {
  const ids: string[] = [];
  const merchants: string[] = [];
  const before = new Map(matches(db).map((m) => [m.transactionId, m]));
  const payments = storedPayments(db);
  if (!payments.length && !before.size) return { ids, merchants };
  const byId = new Map(payments.map((p) => [p.id, p]));

  const lines = db
    .prepare(
      `SELECT t.id, t.date, t.amount_cents AS amountCents,
 t.pending_transaction_id AS pendingId FROM transactions t
 WHERE t.date>=date(?,'-1 day') AND ${VENMO}`,
    )
    .all(
      payments.reduce((low, p) => (p.date < low ? p.date : low), "9999-12-30"),
    ) as (VenmoLine & { pendingId: string | null })[];
  // An answer about a pending line holds for the posted one that replaced it.
  const answers = new Map<string, string | null>();
  for (const line of lines)
    for (const id of [line.id, line.pendingId]) {
      const match = id ? before.get(id) : undefined;
      if (match?.chosen) {
        answers.set(line.id, match.paymentId);
        break;
      }
    }
  const taken = new Set(answers.values());
  const { matched } = matchVenmo(
    payments.filter((p) => !taken.has(p.id)),
    lines.filter((line) => !answers.has(line.id)),
  );
  const wanted = new Map<string, string | null>([...matched, ...answers]);

  const touch = (id: string, row: Named, name: string, note: string | null) => {
    if (!rename(db, id, row, name, note)) return;
    ids.push(id);
    merchants.push(row.merchant, name);
  };
  // Let go of first, since a payment can only be one line at a time.
  for (const [id, match] of before)
    if (!wanted.has(id) || wanted.get(id) !== match.paymentId)
      letGo(db, match, touch);
  const save = db.prepare(
    `INSERT INTO venmo_matches(transaction_id,payment_id,chosen,name,bank_name)
 VALUES(?,?,?,?,?) ON CONFLICT(transaction_id) DO UPDATE
 SET chosen=excluded.chosen, name=excluded.name, bank_name=excluded.bank_name`,
  );
  for (const [id, paymentId] of wanted) {
    const old = before.get(id);
    const same = old?.paymentId === paymentId ? old : undefined;
    const chosen = Number(answers.has(id));
    const payment = paymentId === null ? undefined : byId.get(paymentId);
    if (!payment) {
      if (!same) save.run(id, null, chosen, null, null);
      continue;
    }
    const { name, note } = wording(payment, byId);
    const row = named(db, id);
    const current = bankNameOf(row);
    const bankName = same && current === same.name ? same.bankName : current;
    touch(id, row, name, note);
    if (same?.name !== name || same.bankName !== bankName)
      save.run(id, paymentId, chosen, name, bankName);
  }
  for (const { id, merchant } of fileLines(db, payments)) {
    ids.push(id);
    merchants.push(merchant);
  }
  return { ids, merchants };
}

// What they were for.

/** The split the app made. One the user made carries no payments. */
function dropParts(db: Db, id: string) {
  return db
    .prepare(
      `UPDATE transaction_splits SET deleted_at=datetime('now')
 WHERE transaction_id=@id AND deleted_at IS NULL AND EXISTS(
  SELECT 1 FROM transaction_splits x WHERE x.transaction_id=@id
  AND x.deleted_at IS NULL AND x.payment_id IS NOT NULL)`,
    )
    .run({ id }).changes;
}

/**
 * What a payment was for. What was found before stays, until the user says
 * otherwise, so that the past doesn't move by itself.
 */
function guesser(db: Db, payments: readonly Stored[]) {
  const live = new Set(
    db
      .prepare("SELECT id FROM categories WHERE deleted_at IS NULL")
      .pluck()
      .all() as string[],
  );
  const picked = new Map<string, string>();
  const remember = (note: string | null, categoryId: string | null) => {
    const key = noteKey(note ?? "");
    if (key && categoryId && live.has(categoryId)) picked.set(key, categoryId);
  };
  for (const row of db
    .prepare(
      `SELECT p.note, t.category_id AS categoryId FROM venmo_matches m
 JOIN venmo_payments p ON p.id=m.payment_id
 JOIN transactions t ON t.id=m.transaction_id
 WHERE p.kind='paid' AND t.category_source='user' AND t.deleted_at IS NULL
 ORDER BY p.at, p.id`,
    )
    .all() as { note: string | null; categoryId: string | null }[])
    remember(row.note, row.categoryId);
  for (const p of payments) remember(p.note, p.categoryId);

  const bills = db
    .prepare(
      `SELECT category_id AS categoryId, expected_credit_cents AS share,
 share_out_since IS NOT NULL AS leftOut FROM recurrings
 WHERE decision='confirmed' AND deleted_at IS NULL AND amount_cents<0
  AND expected_credit_cents>0 AND category_id IS NOT NULL ORDER BY id`,
    )
    .all() as { categoryId: string; share: number; leftOut: number }[];
  const providerKeys = loadProviderCategories(db);
  let shops: { merchant: string; categoryId: string }[] | undefined;
  /** Every shop money was spent at, with the category it had last. */
  const shopsOf = () =>
    (shops ??= db
      .prepare(
        `SELECT t.merchant, t.category_id AS categoryId, max(t.date)
 FROM transactions t WHERE t.type='regular' AND t.amount_cents<0
  AND t.has_splits=0 AND t.category_id IS NOT NULL AND ${VISIBLE}
  AND NOT EXISTS(SELECT 1 FROM venmo_matches m WHERE m.transaction_id=t.id)
 GROUP BY t.merchant ORDER BY 3 DESC, 1`,
      )
      .all() as { merchant: string; categoryId: string }[]);

  return (p: Stored, before: string | null) => {
    const bill =
      p.kind === "received"
        ? bills.find((b) => b.share === p.amountCents)
        : undefined;
    const note = p.note ?? "";
    const found = [
      () => p.categoryId,
      () => picked.get(noteKey(note)),
      () => bill?.categoryId,
      () => before,
      () => shopsOf().find((s) => noteNames(note, s.merchant))?.categoryId,
      () => {
        const key = noteCategory(note);
        const group = key?.match(
          /^(RENT_AND_UTILITIES|FOOD_AND_DRINK|GENERAL_MERCHANDISE|[A-Z]+)/,
        )?.[0];
        return resolveProviderCategory(providerKeys, key, group);
      },
    ];
    let categoryId: string | null = null;
    for (const find of found) {
      const id = find();
      if (id && live.has(id)) {
        categoryId = id;
        break;
      }
    }
    return {
      categoryId,
      /** Theirs: the bill already counts without it. */
      excluded: Boolean(bill?.leftOut) && categoryId === bill?.categoryId,
      isShare: bill !== undefined,
    };
  };
}

/**
 * Gives every known payment its category and splits transfers to the bank into
 * theirs. Returns the lines that changed.
 */
function fileLines(db: Db, payments: readonly Stored[]) {
  const lines = db
    .prepare(
      `SELECT t.id, t.date, t.amount_cents AS amountCents, t.merchant,
 t.category_source AS source, m.payment_id AS paymentId,
 m.category_id AS categoryId, m.filed
 FROM venmo_matches m JOIN transactions t ON t.id=m.transaction_id
 WHERE m.payment_id IS NOT NULL AND t.deleted_at IS NULL ORDER BY t.date, t.id`,
    )
    .all() as {
    id: string;
    date: string;
    amountCents: number;
    merchant: string;
    source: string;
    paymentId: string;
    categoryId: string | null;
    filed: number;
  }[];
  const changed: { id: string; merchant: string }[] = [];
  if (!lines.length) return changed;
  const byId = new Map(payments.map((p) => [p.id, p]));
  const guess = guesser(db, payments);
  const saved = new Map<string, Split[]>();
  for (const s of db
    .prepare(
      `SELECT s.id, s.transaction_id AS transactionId, s.category_id AS categoryId,
 s.amount_cents AS amountCents, s.excluded, s.flagged, s.date,
 s.payment_id AS paymentId
 FROM venmo_matches m JOIN transaction_splits s ON s.transaction_id=m.transaction_id
 WHERE s.deleted_at IS NULL ORDER BY s.id`,
    )
    .all() as Split[])
    saved.set(s.transactionId, [...(saved.get(s.transactionId) ?? []), s]);

  for (const line of lines) {
    const payment = byId.get(line.paymentId)!;
    const own = saved.get(line.id) ?? [];
    const ours = own.some((s) => s.paymentId);
    const whole = (categoryId: string | null) => {
      let writes = ours ? dropParts(db, line.id) : 0;
      if (categoryId !== line.categoryId)
        writes += db
          .prepare(
            "UPDATE venmo_matches SET category_id=? WHERE transaction_id=?",
          )
          .run(categoryId, line.id).changes;
      if (writes) changed.push(line);
    };
    if (payment.kind !== "cash-out") {
      whole(guess(payment, line.categoryId).categoryId);
      continue;
    }
    const made = madeOf(payment, payments);
    const parts = [...made.received, ...made.spent].map((id) => byId.get(id)!);
    if (!parts.length) {
      whole(null);
      continue;
    }
    // One payment sent on whole needs no split, unless its day or share does.
    const [only] = parts;
    if (made.exact && parts.length === 1) {
      const found = guess(only!, line.categoryId);
      if (!found.isShare && only!.date.slice(0, 7) === line.date.slice(0, 7)) {
        whole(found.categoryId);
        continue;
      }
    }
    // A split the user made, or one they removed, or a category they gave it.
    if (own.length ? !ours : line.filed || KEPT.has(line.source)) continue;
    const old = new Map(own.map((s) => [s.paymentId, s]));
    const wanted = parts.map((p): Split => {
      const before = old.get(p.id);
      const { categoryId, excluded } = guess(p, before?.categoryId ?? null);
      return {
        id: before?.id ?? randomUUIDv7(),
        transactionId: line.id,
        categoryId,
        amountCents: p.kind === "paid" ? -p.amountCents : p.amountCents,
        excluded,
        date: p.date,
        paymentId: p.id,
      };
    });
    const rest =
      line.amountCents - wanted.reduce((sum, s) => sum + s.amountCents, 0);
    // Older money, or money left in Venmo: nobody knows what for.
    if (rest)
      wanted.push({
        id: old.get(payment.id)?.id ?? randomUUIDv7(),
        transactionId: line.id,
        categoryId: null,
        amountCents: rest,
        excluded: true,
        date: null,
        paymentId: payment.id,
      });
    const key = (s: Split) =>
      JSON.stringify([
        s.id,
        s.categoryId,
        s.amountCents,
        Boolean(s.excluded),
        s.date ?? null,
      ]);
    const have = new Set(own.map(key));
    if (own.length === wanted.length && wanted.every((s) => have.has(key(s))))
      continue;
    replaceSplits(db, line.id, wanted);
    db.prepare("UPDATE venmo_matches SET filed=1 WHERE transaction_id=?").run(
      line.id,
    );
    changed.push(line);
  }
  return changed;
}

// One bank line.

export type PaymentPart = {
  id: string;
  kind: VenmoPayment["kind"];
  person: string | null;
  note: string | null;
  amountCents: number;
  date: string;
};
/** One of the payments a transfer is made of. */
export type FiledPart = PaymentPart & { categoryId: string | null };
export type LinePayment = {
  /** The payment this line is, if that is settled. */
  payment: PaymentPart | null;
  /** For money sent to the bank: what had come in and gone out before it. */
  parts: FiledPart[];
  /** Whether those add up to it. */
  exact: boolean;
  /** The line is split into the parts, whose categories can be picked. */
  filed: boolean;
  /** Nothing is settled, and these could be it. */
  choices: PaymentPart[];
  /** The user said it is none of them. */
  declined: boolean;
};

const part = (p: Stored): PaymentPart => ({
  id: p.id,
  kind: p.kind,
  person: p.person,
  note: p.note,
  amountCents: p.amountCents,
  date: p.date,
});

/** Null for a line no Venmo payment has to do with. */
export function linePayment(
  db: Db,
  line: { id: string; date: string; amountCents: number },
): LinePayment | null {
  const match = db
    .prepare(
      "SELECT payment_id AS paymentId FROM venmo_matches WHERE transaction_id=?",
    )
    .get(line.id) as { paymentId: string | null } | undefined;
  if (
    !match &&
    !db
      .prepare(`SELECT 1 FROM transactions t WHERE t.id=? AND ${VENMO}`)
      .get(line.id)
  )
    return null;
  const payments = storedPayments(db);
  const byId = new Map(payments.map((p) => [p.id, p]));
  const payment = byId.get(match?.paymentId ?? "");
  if (payment) {
    const made =
      payment.kind === "cash-out" ? madeOf(payment, payments) : undefined;
    const filed = new Map(
      (
        db
          .prepare(
            `SELECT payment_id AS id, category_id AS categoryId FROM transaction_splits
 WHERE transaction_id=? AND deleted_at IS NULL AND payment_id IS NOT NULL`,
          )
          .all(line.id) as { id: string; categoryId: string | null }[]
      ).map((s) => [s.id, s.categoryId]),
    );
    return {
      payment: part(payment),
      parts: made
        ? [...made.received, ...made.spent].map((id) => ({
            ...part(byId.get(id)!),
            categoryId: filed.get(id) ?? null,
          }))
        : [],
      filed: filed.size > 0,
      exact: made?.exact ?? false,
      choices: [],
      declined: false,
    };
  }
  const taken = new Set(matches(db).map((m) => m.paymentId));
  const choices = payments
    .filter((p) => !taken.has(p.id) && couldBe(p, line))
    .map(part);
  return choices.length || match
    ? {
        payment: null,
        parts: [],
        exact: false,
        filed: false,
        choices,
        declined: !!match,
      }
    : null;
}

/** The user's word on which payment a line is. Null: none of them. */
export function choosePayment(
  db: Db,
  id: string,
  paymentId: string | null,
  today: string,
) {
  write(db, () => {
    const line = db
      .prepare(
        `SELECT t.id, t.date, t.amount_cents AS amountCents FROM transactions t WHERE t.id=? AND ${VENMO}`,
      )
      .get(id) as VenmoLine | undefined;
    if (!line)
      throw new PaymentError(404, "That Venmo transaction does not exist.");
    if (paymentId !== null) {
      const payment = storedPayments(db).find((p) => p.id === paymentId);
      if (!payment) throw new PaymentError(404, "That payment does not exist.");
      if (
        !couldBe(payment, line) ||
        matches(db).some(
          (m) =>
            m.chosen && m.paymentId === paymentId && m.transactionId !== id,
        )
      )
        throw new PaymentError(409, "That payment is another transaction.");
    }
    // Both the line's old answer and another line's hold on this payment end.
    const ids = [id];
    const merchants: string[] = [];
    for (const match of matches(db))
      if (
        match.transactionId === id ||
        (paymentId !== null && match.paymentId === paymentId)
      )
        letGo(db, match, (of, row, name, note) => {
          if (!rename(db, of, row, name, note)) return;
          ids.push(of);
          merchants.push(row.merchant, name);
        });
    db.prepare(
      "INSERT INTO venmo_matches(transaction_id,payment_id,chosen) VALUES(?,?,1)",
    ).run(id, paymentId);
    afterSync(db, { transactionIds: ids, merchants }, today);
  });
}

/** What one payment inside a transfer was for, in the user's word. */
export function filePart(
  db: Db,
  id: string,
  paymentId: string,
  categoryId: string,
  today: string,
) {
  write(db, () => {
    const line = db
      .prepare(
        `SELECT t.id, t.date, t.amount_cents AS amountCents FROM transactions t WHERE t.id=? AND ${VENMO}`,
      )
      .get(id) as VenmoLine | undefined;
    const known = line && linePayment(db, line);
    if (!known?.filed || !known.parts.some((p) => p.id === paymentId))
      throw new PaymentError(404, "That payment is not part of this.");
    if (
      !db
        .prepare("SELECT 1 FROM categories WHERE id=? AND deleted_at IS NULL")
        .get(categoryId)
    )
      throw new PaymentError(404, "That category does not exist.");
    // Said again, so that the same note follows the newest word on it.
    db.prepare(
      `UPDATE venmo_payments SET category_id=@categoryId WHERE id=@paymentId OR (category_id IS NOT NULL
 AND note=(SELECT note FROM venmo_payments WHERE id=@paymentId) AND note<>'')`,
    ).run({ categoryId, paymentId });
    afterSync(db, { transactionIds: [id], merchants: [] }, today);
  });
}

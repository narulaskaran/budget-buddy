// Venmo payments, as its emails tell of them. Each is a transaction of its own in
// a Venmo account, on the day it was made, and is what counts. The bank only ever
// says "Venmo", and its lines are transfers into or out of that account.
//
// What is learned here is kept as the bank's own facts are: the payment's
// category is the bank's word for it, and `bank_note` says what for. Rules, search
// and bills read these like any other bank fact, and what the user set stays.
import {
  couldBe,
  madeOf,
  matchVenmo,
  noteCategory,
  noteKey,
  noteNames,
  venmoBalance,
  type VenmoLine,
  type VenmoPayment,
} from "@budget-buddy/domain";
import { afterSync } from "./after-sync.ts";
import { durable, write, type Db } from "./database.ts";
import { VISIBLE } from "./filters.ts";
import { VENMO_ACCOUNT } from "./payment-sql.ts";
import { seal, unseal, verifyKey } from "./secrets.ts";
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

/**
 * Brings payments saved by an earlier version into the Venmo account. Run it
 * before anything is shown: until then they count nowhere.
 */
export function settlePayments(db: Db, today: string) {
  const waiting = db
    .prepare(
      "SELECT 1 FROM venmo_payments WHERE transaction_id IS NULL AND kind<>'cash-out' LIMIT 1",
    )
    .get();
  if (waiting) afterSync(db, { transactionIds: [], merchants: [] }, today);
}

/** After the user picks a category: payments with the same note follow. */
export function followPick(db: Db, ids: readonly string[], today: string) {
  const picked = db
    .prepare(
      `SELECT 1 FROM transactions WHERE account_id=?
 AND id IN (SELECT value FROM json_each(?)) LIMIT 1`,
    )
    .get(VENMO_ACCOUNT, JSON.stringify(ids));
  if (picked) afterSync(db, { transactionIds: [], merchants: [] }, today);
}

type Stored = VenmoPayment & {
  person: string | null;
  note: string | null;
  /** What the user picked before it had a transaction. */
  categoryId: string | null;
  transactionId: string | null;
  /** What it was found to be for. */
  foundCategoryId: string | null;
};
type Match = {
  transactionId: string;
  paymentId: string | null;
  chosen: number;
  name: string | null;
  bankName: string | null;
};
type Named = {
  merchant: string;
  source: string;
  bankMerchant: string | null;
  description: string;
  bankNote: string | null;
};

/** The bank's lines that name Venmo. */
const VENMO = `${VISIBLE} AND t.account_id<>'${VENMO_ACCOUNT}'
 AND (t.description LIKE '%venmo%'
 OR t.merchant LIKE '%venmo%' OR t.bank_merchant LIKE '%venmo%')`;
const NAME = "Venmo";
const NOTE_PARTS = 10;

const storedPayments = (db: Db) =>
  db
    .prepare(
      `SELECT id, kind, person, note, amount_cents AS amountCents,
 source AS "from", at, date, category_id AS categoryId,
 transaction_id AS transactionId, found_category_id AS foundCategoryId
 FROM venmo_payments ORDER BY at, id`,
    )
    .all() as Stored[];

const matches = (db: Db) =>
  db
    .prepare(
      `SELECT transaction_id AS transactionId, payment_id AS paymentId, chosen,
 name, bank_name AS bankName FROM venmo_matches`,
    )
    .all() as Match[];

const said = (p: Stored) =>
  [p.person, p.note].filter(Boolean).join(": ") || NAME;

/** The payments a bank line moved the money of. */
function behind(payment: Stored, all: readonly Stored[]) {
  if (payment.kind !== "cash-out") return { parts: [payment], exact: true };
  const { received, spent, exact } = madeOf(payment, all);
  const byId = new Map(all.map((p) => [p.id, p]));
  return { parts: [...received, ...spent].map((id) => byId.get(id)!), exact };
}

/** What a bank line that moved this money is called, and for what. */
function wording(payment: Stored, parts: readonly Stored[]) {
  if (payment.kind !== "cash-out")
    return { name: `${NAME} · Transfer`, note: said(payment) };
  const from = parts.filter((p) => p.kind === "received");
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

/** Gives each payment its transaction. Returns those that had none. */
function openPayments(db: Db, payments: readonly Stored[]) {
  const fresh = payments.filter(
    (p) => p.kind !== "cash-out" && p.transactionId === null,
  );
  if (!fresh.length) return fresh;
  db.prepare(
    "INSERT INTO accounts(id,kind,name) VALUES(?,'cash',?) ON CONFLICT(id) DO NOTHING",
  ).run(VENMO_ACCOUNT, NAME);
  const live = liveCategories(db);
  const add = db.prepare(
    `INSERT INTO transactions(account_id,date,amount_cents,merchant,description,bank_note,category_id,category_source)
 VALUES(?,?,?,?,?,?,?,?) RETURNING id`,
  );
  const link = db.prepare(
    "UPDATE venmo_payments SET transaction_id=? WHERE id=?",
  );
  for (const p of fresh) {
    const person = p.person ?? "someone";
    const picked = p.categoryId && live.has(p.categoryId) ? p.categoryId : null;
    p.transactionId = add
      .pluck()
      .get(
        VENMO_ACCOUNT,
        p.date,
        p.kind === "paid" ? -p.amountCents : p.amountCents,
        `${NAME} · ${person}`,
        p.kind === "paid" ? `You paid ${person}` : `${person} paid you`,
        p.note || null,
        picked,
        picked ? "user" : "none",
      ) as string;
    link.run(p.transactionId, p.id);
  }
  return fresh;
}

const BY_PERSON = new Set(["user", "agent"]);
type Edited = {
  amountCents: number;
  merchant: string;
  merchantSource: string;
  categoryId: string | null;
  categorySource: string;
  notes: string | null;
  notesSource: string;
  excluded: number;
  excludedSource: string;
  reviewed: number;
  reviewedSource: string;
  userType: string | null;
  spreadMonths: number;
  hasSplits: number;
};

/**
 * What was said of a bank line was said of its payments, before they were known.
 * It goes to them, unless they already have a choice of their own, and the line
 * is left as the transfer it is. What names one payment, like a category, goes
 * only where there is one.
 */
function handOver(
  db: Db,
  lineId: string,
  parts: readonly Stored[],
  exact: boolean,
) {
  const read = db.prepare(
    `SELECT amount_cents AS amountCents, merchant, merchant_source AS merchantSource,
 category_id AS categoryId, category_source AS categorySource, notes,
 notes_source AS notesSource, excluded, excluded_source AS excludedSource,
 reviewed, reviewed_source AS reviewedSource, user_type AS userType,
 spread_months AS spreadMonths, has_splits AS hasSplits
 FROM transactions WHERE id=?`,
  );
  const line = read.get(lineId) as Edited;
  const put = (id: string, set: string, ...values: unknown[]) =>
    db.prepare(`UPDATE transactions SET ${set} WHERE id=?`).run(...values, id);
  const lone = parts.length === 1 && exact;
  for (const { transactionId } of parts) {
    const id = transactionId!;
    const own = read.get(id) as Edited;
    if (line.excluded && line.excludedSource !== "rule" && !own.excluded)
      put(id, "excluded=1, excluded_source='user'");
    if (line.reviewed && line.reviewedSource !== "rule" && !own.reviewed)
      put(id, "reviewed=1, reviewed_source='user'");
    if (line.userType === "income" && !own.userType && own.amountCents > 0)
      put(id, "user_type='income'");
    if (!lone) continue;
    if (
      BY_PERSON.has(line.categorySource) &&
      !BY_PERSON.has(own.categorySource)
    )
      put(
        id,
        "category_id=?, category_source=?",
        line.categoryId,
        line.categorySource,
      );
    if (
      BY_PERSON.has(line.merchantSource) &&
      !BY_PERSON.has(own.merchantSource)
    )
      put(
        id,
        "bank_merchant=CASE WHEN merchant_source='provider' THEN merchant ELSE bank_merchant END, merchant=?, merchant_source=?",
        line.merchant,
        line.merchantSource,
      );
    if (line.notes && line.notesSource !== "rule" && !own.notes)
      put(id, "notes=?, notes_source=?", line.notes, line.notesSource);
    if (line.spreadMonths > 1 && own.spreadMonths === 1)
      put(id, "spread_months=?", line.spreadMonths);
    if (line.hasSplits && !own.hasSplits)
      db.prepare(
        "UPDATE transaction_splits SET transaction_id=? WHERE transaction_id=? AND deleted_at IS NULL",
      ).run(id, lineId);
    db.prepare(
      `INSERT INTO transaction_tags(transaction_id,tag_id,tag_source)
 SELECT @id, x.tag_id, x.tag_source FROM transaction_tags x
 WHERE x.transaction_id=@lineId AND x.deleted_at IS NULL AND x.tag_source<>'rule'
  AND NOT EXISTS(SELECT 1 FROM transaction_tags y WHERE y.transaction_id=@id
   AND y.tag_id=x.tag_id AND (y.deleted_at IS NULL OR y.tag_source='removed'))`,
    ).run({ id, lineId });
  }
  if (lone && BY_PERSON.has(line.categorySource))
    put(lineId, "category_id=NULL, category_source='none'");
  if (lone && line.spreadMonths > 1) put(lineId, "spread_months=1");
  if (line.userType && line.userType !== "transfer")
    put(lineId, "user_type=NULL");

  // A bill it was the payment of was paid by the payment.
  const bill = db
    .prepare(
      `SELECT id, amount_cents AS amountCents FROM recurring_occurrences
 WHERE matched_transaction_id=? AND deleted_at IS NULL`,
    )
    .get(lineId) as { id: string; amountCents: number } | undefined;
  if (!bill) return;
  const off = (p: Stored) =>
    Math.abs(
      (p.kind === "paid" ? -p.amountCents : p.amountCents) - bill.amountCents,
    );
  const payer = lone
    ? parts[0]
    : [...parts].sort((a, b) => off(a) - off(b)).find((p) => !off(p));
  if (payer)
    db.prepare(
      "UPDATE recurring_occurrences SET matched_transaction_id=NULL WHERE matched_transaction_id=?",
    ).run(payer.transactionId);
  db.prepare(
    "UPDATE recurring_occurrences SET matched_transaction_id=? WHERE id=?",
  ).run(payer?.transactionId ?? null, bill.id);
}

/**
 * Gives every payment its transaction and category, and works out again which
 * bank lines moved their money. Runs with every sync, before the rules. Running
 * it again changes nothing.
 */
export function namePayments(
  db: Db,
  today: string,
): { ids: string[]; merchants: string[] } {
  const ids: string[] = [];
  const merchants: string[] = [];
  const before = new Map(matches(db).map((m) => [m.transactionId, m]));
  const payments = storedPayments(db);
  if (!payments.length && !before.size) return { ids, merchants };
  const byId = new Map(payments.map((p) => [p.id, p]));
  const fresh = new Set(openPayments(db, payments));
  for (const p of fresh) {
    ids.push(p.transactionId!);
    merchants.push(`${NAME} · ${p.person ?? "someone"}`);
  }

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
  const held = new Map<string, string>();
  for (const line of lines)
    for (const id of [line.id, line.pendingId]) {
      const match = id ? before.get(id) : undefined;
      if (!match) continue;
      if (match.chosen) answers.set(line.id, match.paymentId);
      else if (match.paymentId) held.set(line.id, match.paymentId);
      break;
    }
  const taken = new Set(answers.values());
  const matched = matchVenmo(
    payments.filter((p) => !taken.has(p.id)),
    lines.filter((line) => !answers.has(line.id)),
    held,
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
    const { parts, exact } = behind(payment, payments);
    const { name, note } = wording(payment, parts);
    const row = named(db, id);
    const current = bankNameOf(row);
    const bankName =
      same?.name && current === same.name ? same.bankName : current;
    // A name is saved with the match, so without one it is new here.
    const news = same?.name ? parts.filter((p) => fresh.has(p)) : parts;
    if (news.length) {
      handOver(db, id, news, exact && news.length === parts.length);
      ids.push(id, ...news.map((p) => p.transactionId!));
      merchants.push(row.merchant);
    }
    touch(id, named(db, id), name, note);
    if (same?.name !== name || same.bankName !== bankName)
      save.run(id, paymentId, chosen, name, bankName);
  }
  ids.push(...filePayments(db, payments));
  saveBalance(db, payments, today);
  return { ids, merchants };
}

/** Shown as an estimate, until the user says what it is and it goes on from there. */
function saveBalance(db: Db, payments: readonly Stored[], today: string) {
  const account = db
    .prepare("SELECT balance_cents AS balanceCents FROM accounts WHERE id=?")
    .get(VENMO_ACCOUNT) as { balanceCents: number | null } | undefined;
  if (!account) return;
  const known = db
    .prepare(
      `SELECT date, balance_cents AS balanceCents FROM balance_snapshots
 WHERE account_id=? AND estimated=0 AND balance_cents IS NOT NULL
 AND deleted_at IS NULL ORDER BY date DESC LIMIT 1`,
    )
    .get(VENMO_ACCOUNT) as { date: string; balanceCents: number } | undefined;
  const balance = venmoBalance(payments, known);
  if (balance === account.balanceCents) return;
  db.prepare("UPDATE accounts SET balance_cents=?, as_of=? WHERE id=?").run(
    balance,
    today,
    VENMO_ACCOUNT,
  );
  db.prepare(
    `INSERT INTO balance_snapshots(account_id,date,balance_cents,estimated)
 VALUES(?,?,?,1) ON CONFLICT(account_id,date) WHERE deleted_at IS NULL
 DO UPDATE SET balance_cents=excluded.balance_cents, estimated=1`,
  ).run(VENMO_ACCOUNT, today, balance);
}

// What they were for.

const liveCategories = (db: Db) =>
  new Set(
    db
      .prepare("SELECT id FROM categories WHERE deleted_at IS NULL")
      .pluck()
      .all() as string[],
  );

/**
 * What a payment was for. What was found before stays, until the user says
 * otherwise, so that the past doesn't move by itself.
 */
function guesser(db: Db) {
  const live = liveCategories(db);
  const picked = new Map<string, string>();
  for (const row of db
    .prepare(
      `SELECT p.note, t.category_id AS categoryId FROM venmo_payments p
 JOIN transactions t ON t.id=p.transaction_id
 WHERE t.category_source='user' AND t.deleted_at IS NULL ORDER BY p.at, p.id`,
    )
    .all() as { note: string | null; categoryId: string | null }[]) {
    const key = noteKey(row.note ?? "");
    if (key && row.categoryId && live.has(row.categoryId))
      picked.set(key, row.categoryId);
  }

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
  AND t.account_id<>'${VENMO_ACCOUNT}'
  AND NOT EXISTS(SELECT 1 FROM venmo_matches m WHERE m.transaction_id=t.id)
 GROUP BY t.merchant ORDER BY 3 DESC, 1`,
      )
      .all() as { merchant: string; categoryId: string }[]);

  return (p: Stored) => {
    const bill =
      p.kind === "received"
        ? bills.find((b) => b.share === p.amountCents)
        : undefined;
    const note = p.note ?? "";
    const found = [
      () => picked.get(noteKey(note)),
      () => bill?.categoryId,
      () => p.foundCategoryId,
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
      /** The bill already counts without this category's share. */
      leftOutOf: bill?.leftOut ? bill.categoryId : null,
    };
  };
}

/** Works out what every payment was for. Returns the transactions that changed. */
function filePayments(db: Db, payments: readonly Stored[]) {
  const changed: string[] = [];
  const rows = new Map(
    (
      db
        .prepare(
          `SELECT id, category_id AS categoryId, category_source AS source,
 excluded, excluded_source AS excludedSource FROM transactions WHERE account_id=?`,
        )
        .all(VENMO_ACCOUNT) as {
        id: string;
        categoryId: string | null;
        source: string;
        excluded: number;
        excludedSource: string;
      }[]
    ).map((row) => [row.id, row]),
  );
  const guess = guesser(db);
  const save = db.prepare(
    "UPDATE venmo_payments SET found_category_id=? WHERE id=?",
  );
  const leave = db.prepare("UPDATE transactions SET excluded=? WHERE id=?");
  for (const p of payments) {
    const row = rows.get(p.transactionId ?? "");
    if (!row) continue;
    const { categoryId, leftOutOf } = guess(p);
    if (categoryId !== p.foundCategoryId) save.run(categoryId, p.id);
    const shown = ["provider", "none"].includes(row.source)
      ? categoryId
      : row.categoryId;
    // Left out by nobody's choice but the bill's, so it follows the bill.
    const out = Number(leftOutOf !== null && leftOutOf === shown);
    const moves = row.excludedSource === "none" && row.excluded !== out;
    if (moves) leave.run(out, row.id);
    if (moves || categoryId !== p.foundCategoryId || shown !== row.categoryId)
      changed.push(row.id);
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
  /** The payment's own transaction. A transfer to the bank has none. */
  transactionId: string | null;
};
export type LinePayment = {
  /** What Venmo said of the transfer this line is, if that is known. */
  payment: PaymentPart | null;
  /** The payments whose money it moved. */
  parts: PaymentPart[];
  /** Whether those add up to it. */
  exact: boolean;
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
  transactionId: p.transactionId,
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
  const payment = payments.find((p) => p.id === match?.paymentId);
  if (payment) {
    const { parts, exact } = behind(payment, payments);
    return {
      payment: part(payment),
      parts: parts.map(part),
      exact,
      choices: [],
      declined: false,
    };
  }
  const taken = new Set(matches(db).map((m) => m.paymentId));
  const choices = payments
    .filter((p) => !taken.has(p.id) && couldBe(p, line))
    .map(part);
  return choices.length || match
    ? { payment: null, parts: [], exact: false, choices, declined: !!match }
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

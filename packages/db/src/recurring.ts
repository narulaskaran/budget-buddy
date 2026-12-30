// Recurring bills: detection, occurrence matching and user edits.
//
// Detection is derived data: each run works out a merchant's bills from its whole
// history. A bill the user touched keeps what they set. Occurrences are derived
// too (rebuildOccurrences), except the ones a user skipped or linked.
// Detection after a sync runs in the caller's transaction and does not retype.
import { randomUUIDv7 } from "node:crypto";
import {
  addDays,
  addMonths,
  creditFits,
  dayOfMonth,
  daysBetween,
  detectRecurring,
  dueDatesFor,
  dueOn,
  fitsAmount,
  matchBills,
  matchCredits,
  MATCH_WINDOW_DAYS,
  merchantKey,
  monthOf,
  RECURRING_INTERVALS,
  TRANSFER_WINDOW_DAYS,
  nextDueDate,
  occurrenceStatus,
  probablyEnded,
  yearlyCostCents,
  type BillSchedule,
  type RecurringCandidate,
  type RecurringInterval,
  type RecurringTx,
  type Split,
} from "@budget-buddy/domain";
import { edit, type Mutation } from "./audit.ts";
import { afterCursor, decodeCursor, takePage } from "./cursor.ts";
import { write, type Db } from "./database.ts";
import { MOVED, VENMO_ACCOUNT } from "./payment-sql.ts";
import { replaceSplits, splitState } from "./split-store.ts";
import {
  coveredOccurrenceIds,
  listScheduled,
  scheduledTaken,
} from "./scheduled.ts";
import { retype } from "./typing.ts";
import type { Page } from "./accounts.ts";

const INTERVALS = new Set<string>(RECURRING_INTERVALS);

export type RecurringRow = {
  id: string;
  name: string;
  merchant: string | null;
  interval: RecurringInterval | null;
  amountCents: number | null;
  expectedCreditCents: number | null;
  /** The share is left out when the bill is paid, not waited for. */
  shareLeftOut: boolean;
  categoryId: string | null;
  decision: "suggested" | "confirmed" | "dismissed" | null;
  priceChanged: boolean;
  priceChange: {
    oldAmountCents: number;
    newAmountCents: number;
    date: string;
  } | null;
  nextDate: string | null;
  yearlyCostCents: number | null;
  yearlyIncomeCents: number | null;
  stopped: boolean;
  ended: boolean;
  varying: boolean;
  anchorDay: number | null;
  anchorDay2: number | null;
  /** The category of its latest filed charge, for a bill that has none. */
  chargeCategoryId: string | null;
};

export type Charge = {
  transactionId: string;
  accountId: string;
  date: string;
  amountCents: number;
};

export type OccurrenceRow = {
  id: string;
  recurringId: string;
  dueDate: string;
  amountCents: number;
  categoryId: string | null;
  status: "expected" | "matched" | "skipped" | "overdue";
  matchedTransactionId: string | null;
  credit: boolean;
};

type StoredBill = {
  id: string;
  name: string;
  merchant: string | null;
  interval: string | null;
  amount_cents: number | null;
  expected_credit_cents: number | null;
  share_out_since: string | null;
  category_id: string | null;
  decision: string | null;
  price_changed: number;
  deleted_at: string | null;
  anchor_day: number | null;
  anchor_day2: number | null;
  anchor_date: string | null;
  amount_varies: number;
  next_date: string | null;
};

type StoredOcc = {
  id: string;
  recurring_id: string;
  due_date: string;
  amount_cents: number;
  category_id: string | null;
  status: string;
  matched_transaction_id: string | null;
  deleted_at: string | null;
};

const OCC_SELECT = `SELECT id, recurring_id, due_date, amount_cents, category_id, status,
  matched_transaction_id, deleted_at FROM recurring_occurrences`;

const BILL_SELECT = `SELECT id, name, merchant, interval, amount_cents, expected_credit_cents,
  share_out_since, category_id, decision, price_changed, deleted_at, anchor_day, anchor_day2,
  anchor_date, amount_varies, next_date FROM recurrings`;

function asInterval(value: string | null): RecurringInterval | null {
  return value && INTERVALS.has(value) ? (value as RecurringInterval) : null;
}

const TX_SELECT = `SELECT t.id, t.account_id AS accountId, t.date, t.amount_cents AS amountCents,
        t.merchant, t.pending, t.deleted_at AS deletedAt, t.voided, t.category_id AS categoryId,
        t.plaid_primary AS plaidPrimary, t.plaid_detailed AS plaidDetailed,
        t.user_type AS userType, t.rule_type AS ruleType, t.refund_of AS refundOf,
        t.pending_transaction_id AS pendingTransactionId, a.kind AS accountKind
       FROM transactions t JOIN accounts a ON a.id = t.account_id`;

type TxRow = {
  id: string;
  accountId: string;
  date: string;
  amountCents: number;
  merchant: string;
  pending: number;
  deletedAt: string | null;
  voided: number;
  categoryId: string | null;
  plaidPrimary: string | null;
  plaidDetailed: string | null;
  userType: RecurringTx["userType"] | null;
  ruleType: RecurringTx["ruleType"] | null;
  refundOf: string | null;
  pendingTransactionId: string | null;
  accountKind: RecurringTx["accountKind"];
};

function toTx(row: TxRow): RecurringTx {
  // Money between people, like any bank's word for it, starts no bill by itself.
  if (row.accountId === VENMO_ACCOUNT)
    row.plaidPrimary = row.amountCents > 0 ? "TRANSFER_IN" : "TRANSFER_OUT";
  return {
    id: row.id,
    accountId: row.accountId,
    date: row.date,
    amountCents: row.amountCents,
    merchant: row.merchant,
    pending: row.pending === 1,
    deleted: row.deletedAt !== null,
    voided: row.voided === 1,
    categoryId: row.categoryId,
    plaidPrimary: row.plaidPrimary ?? undefined,
    plaidDetailed: row.plaidDetailed ?? undefined,
    userType: row.userType ?? undefined,
    ruleType: row.ruleType ?? undefined,
    refundOf: row.refundOf ?? undefined,
    pendingTransactionId: row.pendingTransactionId ?? undefined,
    accountKind: row.accountKind,
  };
}

export function loadTransactions(
  db: Db,
  merchants?: readonly string[],
): RecurringTx[] {
  if (!merchants)
    return (db.prepare(`${TX_SELECT} WHERE NOT ${MOVED}`).all() as TxRow[]).map(
      toTx,
    );
  if (!merchants.length) return [];
  const keys = new Set(merchants.map(merchantKey));
  // The stored spellings, so that the rows themselves come from the index.
  const names = (
    db
      .prepare("SELECT DISTINCT merchant FROM transactions")
      .pluck()
      .all() as string[]
  ).filter((name) => keys.has(merchantKey(name)));
  if (!names.length) return [];
  return (
    db
      .prepare(
        `${TX_SELECT} WHERE t.merchant IN (SELECT value FROM json_each(?))
         AND NOT ${MOVED}`,
      )
      .all(JSON.stringify(names)) as TxRow[]
  ).map(toTx);
}

/** Money in that could be a share of a bill, paid back. */
function loadCredits(db: Db, from: string, to: string): RecurringTx[] {
  // Money sent from another own account the same week is not from a roommate,
  // however close its amount. Typing pairs the two only after bills are matched.
  const sent = new Map<number, { accountId: string; date: string }[]>();
  for (const row of db
    .prepare(
      `SELECT account_id AS accountId, date, -amount_cents AS cents
       FROM transactions WHERE amount_cents < 0 AND date BETWEEN ? AND ?
       AND plaid_primary='TRANSFER_OUT' AND deleted_at IS NULL AND voided=0
       AND coalesce(user_type,rule_type,'transfer')='transfer'`,
    )
    .all(
      addDays(from, -TRANSFER_WINDOW_DAYS),
      addDays(to, TRANSFER_WINDOW_DAYS),
    ) as { accountId: string; date: string; cents: number }[]) {
    const same = sent.get(row.cents);
    if (same) same.push(row);
    else sent.set(row.cents, [row]);
  }
  const ownMoney = (t: RecurringTx) =>
    (t.userType ?? t.ruleType) !== "regular" &&
    sent
      .get(t.amountCents)
      ?.some(
        (other) =>
          t.accountId !== VENMO_ACCOUNT &&
          other.accountId !== t.accountId &&
          Math.abs(daysBetween(other.date, t.date)) <= TRANSFER_WINDOW_DAYS,
      );
  return (
    db
      .prepare(
        `${TX_SELECT} WHERE t.amount_cents > 0 AND t.date >= ? AND t.date <= ?
         AND NOT ${MOVED}`,
      )
      .all(from, to) as TxRow[]
  )
    .map(toTx)
    .filter((t) => creditFits(t) && !ownMoney(t));
}

function bills(db: Db): StoredBill[] {
  return db.prepare(BILL_SELECT).all() as StoredBill[];
}

function billById(db: Db, id: string): StoredBill | undefined {
  return db.prepare(`${BILL_SELECT} WHERE id=?`).get(id) as
    StoredBill | undefined;
}

function occurrencesOf(db: Db, recurringId: string): StoredOcc[] {
  return db
    .prepare(
      `${OCC_SELECT} WHERE recurring_id=? AND deleted_at IS NULL ORDER BY due_date, id`,
    )
    .all(recurringId) as StoredOcc[];
}

function scheduleOf(bill: StoredBill): BillSchedule | null {
  const interval = asInterval(bill.interval);
  if (!interval || bill.amount_cents === null) return null;
  return {
    interval,
    anchorDay: bill.anchor_day,
    anchorDay2: bill.anchor_day2,
    anchorDate: bill.anchor_date,
    varying: bill.amount_varies === 1,
    amountCents: bill.amount_cents,
  };
}

function paidAmounts(db: Db, billId: string) {
  return db
    .prepare(
      `SELECT t.date, t.amount_cents AS amountCents
       FROM recurring_occurrences o
       JOIN transactions t ON t.id = o.matched_transaction_id
       WHERE o.recurring_id=? AND o.deleted_at IS NULL AND o.amount_cents<0
         AND t.deleted_at IS NULL AND t.voided=0
       ORDER BY t.date, t.id`,
    )
    .all(billId) as { date: string; amountCents: number }[];
}

function lastChargeDate(db: Db, bill: StoredBill): string | null {
  return (
    (db
      .prepare(
        `SELECT t.date FROM recurring_occurrences o
         JOIN transactions t ON t.id = o.matched_transaction_id
         WHERE o.recurring_id=? AND o.deleted_at IS NULL AND o.matched_transaction_id IS NOT NULL
           AND t.deleted_at IS NULL AND t.voided=0
         ORDER BY t.date DESC LIMIT 1`,
      )
      .pluck()
      .get(bill.id) as string | undefined) ?? null
  );
}

/** The category of a bill's latest filed charge. */
export function chargeCategory(db: Db, billId: string): string | null {
  return (
    (db
      .prepare(
        `SELECT t.category_id FROM recurring_occurrences o
         JOIN transactions t ON t.id = o.matched_transaction_id
         WHERE o.recurring_id=? AND o.deleted_at IS NULL AND t.deleted_at IS NULL
           AND t.voided=0 AND t.category_id IS NOT NULL
         ORDER BY t.date DESC LIMIT 1`,
      )
      .pluck()
      .get(billId) as string | undefined) ?? null
  );
}

/** What has been paid to (or received from) a bill, oldest first. */
function chargesOf(db: Db, bill: StoredBill): Charge[] {
  const inflow = (bill.amount_cents ?? 0) > 0;
  return occurrencesOf(db, bill.id)
    .flatMap((o) => {
      // A roommate's share is not one of the bill's charges.
      if (o.amount_cents > 0 !== inflow) return [];
      const tx = liveTx(db, o.matched_transaction_id);
      return tx
        ? [
            {
              transactionId: tx.id,
              accountId: tx.accountId,
              date: tx.date,
              amountCents: tx.amountCents,
            },
          ]
        : [];
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}

function endedOf(db: Db, bill: StoredBill, today: string): boolean {
  const interval = asInterval(bill.interval);
  if (!interval) return false;
  return probablyEnded(lastChargeDate(db, bill), interval, today);
}

/**
 * What the user changed and has not since changed back: `row\0field`, and the
 * rows. Undoing a change takes it out again.
 */
function userMarks(db: Db) {
  const log = db
    .prepare(
      `SELECT row_id AS rowId, field, before, after FROM audit_log
       WHERE entity IN ('recurrings','recurring_occurrences') AND actor='user'
       ORDER BY rowid`,
    )
    .all() as {
    rowId: string;
    field: string;
    before: string;
    after: string;
  }[];
  const net = new Map<string, { before: string; after: string }>();
  for (const { rowId, field, before, after } of log) {
    const key = `${rowId}\0${field}`;
    net.set(key, { before: net.get(key)?.before ?? before, after });
  }
  const fields = new Set<string>();
  const rows = new Set<string>();
  /** The amount each bill had before the user set another. */
  const amounts = new Map<string, number>();
  for (const [key, { before, after }] of net) {
    if (before === after) continue;
    fields.add(key);
    const [id, field] = key.split("\0") as [string, string];
    rows.add(id);
    const amount: unknown = before === null ? null : JSON.parse(before);
    if (field === "amount_cents" && typeof amount === "number")
      amounts.set(id, amount);
  }
  return { fields, rows, amounts };
}

/** Matched transaction ids of each bill's live occurrences. */
function matchedByBill(db: Db): Map<string, string[]> {
  const rows = db
    .prepare(
      `SELECT recurring_id AS bill, matched_transaction_id AS tx FROM recurring_occurrences
       WHERE deleted_at IS NULL AND matched_transaction_id IS NOT NULL`,
    )
    .all() as { bill: string; tx: string }[];
  const map = new Map<string, string[]>();
  for (const { bill, tx } of rows) {
    const list = map.get(bill);
    if (list) list.push(tx);
    else map.set(bill, [tx]);
  }
  return map;
}

type Wanted = {
  billId: string;
  credit: boolean;
  due: string;
  amount: number;
  category: string | null;
  tx: string | null;
};

const slot = (billId: string, credit: boolean, due: string) =>
  `${billId} ${Number(credit)} ${due}`;

/** Credits are the inflow rows of an outflow bill. */
const isCredit = (bill: StoredBill, amountCents: number) =>
  amountCents > 0 && (bill.amount_cents ?? 0) < 0;

const sharesOut = (bill: StoredBill) =>
  bill.share_out_since !== null && !!bill.expected_credit_cents;

/** Your part of a charge, and the share left out. Null if nothing is left. */
function shareParts(
  tx: { id: string; amountCents: number; categoryId: string | null },
  share: number,
): Split[] | null {
  const mine = tx.amountCents + share;
  if (share <= 0 || mine >= 0) return null;
  const part = (amountCents: number, excluded: boolean): Split => ({
    id: randomUUIDv7(),
    transactionId: tx.id,
    categoryId: tx.categoryId,
    amountCents,
    excluded,
  });
  return [part(mine, false), part(-share, true)];
}

/**
 * Splits new charges of bills whose share is left out. One that was ever split
 * is the user's to change, so it is not split again.
 */
export function splitShares(db: Db) {
  const rows = db
    .prepare(
      `SELECT t.id, t.amount_cents AS amountCents, t.category_id AS categoryId,
        r.expected_credit_cents AS share
       FROM recurrings r JOIN recurring_occurrences o ON o.recurring_id=r.id
       JOIN transactions t ON t.id=o.matched_transaction_id
       WHERE r.share_out_since IS NOT NULL AND r.expected_credit_cents>0
        AND r.decision='confirmed' AND o.deleted_at IS NULL AND o.amount_cents<0
        AND t.deleted_at IS NULL AND t.voided=0 AND t.date>=r.share_out_since
        AND NOT EXISTS(SELECT 1 FROM transaction_splits s WHERE s.transaction_id=t.id)`,
    )
    .all() as {
    id: string;
    amountCents: number;
    categoryId: string | null;
    share: number;
  }[];
  for (const row of rows) {
    const parts = shareParts(row, row.share);
    if (parts) replaceSplits(db, row.id, parts);
  }
}

/** A linked transaction, followed from pending to posted. */
function liveTx(db: Db, id: string | null): RecurringTx | null {
  if (!id) return null;
  const row = db
    .prepare(
      `${TX_SELECT} WHERE t.id IN (SELECT @id UNION ALL
        SELECT id FROM transactions WHERE pending_transaction_id=@id AND pending=0
         AND deleted_at IS NULL AND voided=0)
       AND t.deleted_at IS NULL AND t.voided=0
       ORDER BY t.pending_transaction_id IS NOT @id LIMIT 1`,
    )
    .get({ id }) as TxRow | undefined;
  return row ? toTx(row) : null;
}

/** The schedule's due dates for one bill, before any matching. */
function scheduledFor(
  bill: StoredBill,
  today: string,
  related: readonly RecurringTx[],
  stored: readonly StoredOcc[],
  linkedStart: string | undefined,
): Wanted[] {
  const schedule = scheduleOf(bill);
  if (!schedule) return [];
  const { amountCents: amount, varying } = schedule;
  let first = linkedStart;
  if (!first)
    for (const t of related)
      if (
        (!first || t.date < first) &&
        fitsAmount(t.amountCents, amount, amount, varying)
      )
        first = t.date;
  const start =
    bill.next_date ??
    addDays(first ?? today, -MATCH_WINDOW_DAYS[schedule.interval]);
  const dues = dueDatesFor({ ...schedule, start }, today);
  const credit =
    schedule.amountCents < 0 ? (bill.expected_credit_cents ?? 0) : 0;
  const row = (due: string, isCredit: boolean): Wanted => ({
    billId: bill.id,
    credit: isCredit,
    due,
    amount: isCredit ? credit : schedule.amountCents,
    category: bill.category_id,
    tx: null,
  });
  const rows = dues.map((due) => row(due, false));
  if (credit) rows.push(...dues.map((due) => row(addDays(due, 1), true)));
  // An edited next date starts a new phase. What came before it stays as it was.
  if (bill.next_date)
    for (const o of stored) {
      const isOld = isCredit(bill, o.amount_cents);
      if (o.due_date >= bill.next_date || (isOld && !credit)) continue;
      if (
        !o.deleted_at &&
        (o.due_date < today || o.matched_transaction_id !== null)
      )
        rows.push(row(o.due_date, isOld));
    }
  return rows;
}

type Prefetched = {
  transactions: RecurringTx[];
  /** Null means `transactions` holds every transaction in the ledger. */
  merchantKeys: ReadonlySet<string> | null;
  marks: ReturnType<typeof userMarks>;
};

/**
 * Makes the occurrences of these bills, and no others, what their stored
 * schedules and the transactions say, writing only the differences. A confirmed
 * bill has a schedule; a stopped one keeps what was paid; any other has none.
 * Bills that compete for a charge must be given together.
 */
export function rebuildOccurrences(
  db: Db,
  bills: readonly StoredBill[],
  today: string,
  prefetched?: Prefetched,
) {
  if (!bills.length) return;
  const ids = JSON.stringify(bills.map((b) => b.id));
  const stored = db
    .prepare(
      `${OCC_SELECT} WHERE recurring_id IN (SELECT value FROM json_each(?))
       ORDER BY deleted_at IS NOT NULL, id`,
    )
    .all(ids) as StoredOcc[];
  const storedOf = new Map<string, StoredOcc[]>(bills.map((b) => [b.id, []]));
  for (const o of stored) storedOf.get(o.recurring_id)!.push(o);
  const marks = prefetched?.marks ?? userMarks(db);
  const taken = new Set(
    (
      db
        .prepare(
          `SELECT matched_transaction_id FROM recurring_occurrences
         WHERE deleted_at IS NULL AND matched_transaction_id IS NOT NULL
           AND recurring_id NOT IN (SELECT value FROM json_each(?))`,
        )
        .pluck()
        .all(ids) as string[]
    ).concat(scheduledTaken(db)),
  );
  const billMerchants = bills.flatMap((b) => b.merchant ?? []);
  let transactions: RecurringTx[];
  if (!prefetched) {
    transactions = loadTransactions(db, billMerchants);
  } else if (prefetched.merchantKeys === null) {
    const want = new Set(billMerchants.map(merchantKey));
    transactions = prefetched.transactions.filter((t) =>
      want.has(merchantKey(t.merchant)),
    );
  } else {
    const missing = billMerchants.filter(
      (m) => !prefetched.merchantKeys!.has(merchantKey(m)),
    );
    const want = new Set(billMerchants.map(merchantKey));
    transactions = prefetched.transactions.filter((t) =>
      want.has(merchantKey(t.merchant)),
    );
    if (missing.length)
      transactions = transactions.concat(loadTransactions(db, missing));
  }
  const byMerchant = new Map<string, RecurringTx[]>();
  for (const t of transactions) {
    const key = merchantKey(t.merchant);
    const list = byMerchant.get(key);
    if (list) list.push(t);
    else byMerchant.set(key, [t]);
  }

  const kept = new Set<string>();
  const writes: { old: StoredOcc; status: string; tx: string | null }[] = [];
  const wanted: Wanted[] = [];
  const linkedDates = new Map<string, string[]>();
  const stopped = new Set<string>();
  for (const bill of bills) {
    if (bill.decision !== "confirmed") continue;
    if (bill.deleted_at) stopped.add(bill.id);
    const window =
      MATCH_WINDOW_DAYS[asInterval(bill.interval) ?? ("monthly" as const)];
    // Skipped and linked occurrences are the user's: kept, never recomputed.
    const pinned = storedOf
      .get(bill.id)!
      .filter(
        (o) => marks.rows.has(o.id) && !(bill.deleted_at && o.deleted_at),
      );
    let linkedStart: string | undefined;
    for (const o of pinned) {
      const tx =
        o.status === "skipped" ? null : liveTx(db, o.matched_transaction_id);
      if (tx) {
        taken.add(tx.id);
        const dates = linkedDates.get(bill.id);
        if (dates) dates.push(tx.date);
        else linkedDates.set(bill.id, [tx.date]);
        if (marks.fields.has(`${bill.id}\0$created`))
          linkedStart =
            linkedStart && linkedStart < o.due_date ? linkedStart : o.due_date;
      }
      const status =
        o.status === "skipped"
          ? "skipped"
          : occurrenceStatus({
              dueDate: o.due_date,
              today,
              matchedTransactionId: tx?.id ?? null,
            });
      kept.add(o.id);
      writes.push({ old: o, status, tx: tx?.id ?? null });
    }
    const covered = (w: Wanted) =>
      pinned.some(
        (o) =>
          isCredit(bill, o.amount_cents) === w.credit &&
          Math.abs(daysBetween(o.due_date, w.due)) <= window,
      );
    wanted.push(
      ...scheduledFor(
        bill,
        today,
        byMerchant.get(merchantKey(bill.merchant ?? "")) ?? [],
        storedOf.get(bill.id)!,
        linkedStart,
      ).filter((w) => !covered(w)),
    );
  }

  const bySlot = new Map(
    wanted.map((w) => [slot(w.billId, w.credit, w.due), w]),
  );
  const open = [...bySlot.values()];
  const free = transactions.filter((t) => !taken.has(t.id));
  const matches = matchBills(
    bills.flatMap((bill) => {
      const schedule = scheduleOf(bill);
      if (!schedule || !bill.merchant) return [];
      return [
        {
          id: bill.id,
          merchant: bill.merchant,
          interval: schedule.interval,
          amountCents: schedule.amountCents,
          varying: schedule.varying,
          occurrences: open
            .filter((w) => !w.credit && w.billId === bill.id)
            .map((w) => ({
              id: slot(w.billId, false, w.due),
              dueDate: w.due,
              amountCents: w.amount,
            })),
        },
      ];
    }),
    free,
  );
  for (const m of matches) bySlot.get(m.occurrenceId)!.tx = m.transactionId;
  const out = new Set(bills.filter(sharesOut).map((b) => b.id));
  const credits = open.filter((w) => w.credit && !out.has(w.billId));
  if (credits.length) {
    const dates = credits.map((w) => w.due).sort();
    const used = new Set([...taken, ...matches.map((m) => m.transactionId)]);
    for (const m of matchCredits(
      credits.map((w) => ({
        id: slot(w.billId, true, w.due),
        dueDate: w.due,
        amountCents: w.amount,
      })),
      loadCredits(
        db,
        addDays(dates[0]!, -5),
        addDays(dates[dates.length - 1]!, 5),
      ).filter((t) => !used.has(t.id)),
    ))
      bySlot.get(m.occurrenceId)!.tx = m.transactionId;
  }

  // A bill that has ended, or was stopped, expects nothing more.
  const paidOn = new Map(transactions.map((t) => [t.id, t.date]));
  const lastPaid = new Map<string, string>();
  const notePaid = (billId: string, date: string) => {
    if (date > (lastPaid.get(billId) ?? "")) lastPaid.set(billId, date);
  };
  for (const [billId, dates] of linkedDates)
    for (const date of dates) notePaid(billId, date);
  for (const w of open)
    if (!w.credit && w.tx) notePaid(w.billId, paidOn.get(w.tx)!);
  const endedAfter = new Map(
    bills.flatMap((bill) => {
      const interval = asInterval(bill.interval);
      const last = lastPaid.get(bill.id) ?? null;
      return interval && probablyEnded(last, interval, today)
        ? [[bill.id, last!] as const]
        : [];
    }),
  );
  // A share left out lowers a bill still to be paid, and goes when it is paid.
  const settled = (w: Wanted) => {
    if (!w.credit || !out.has(w.billId)) return false;
    const charge = bySlot.get(slot(w.billId, false, addDays(w.due, -1)));
    return !charge || charge.tx !== null;
  };
  const result = open.filter(
    (w) =>
      !settled(w) &&
      (w.tx !== null ||
        (!stopped.has(w.billId) &&
          w.due <= (endedAfter.get(w.billId) ?? w.due))),
  );

  const existing = new Map<string, StoredOcc>();
  const billOf = new Map(bills.map((b) => [b.id, b]));
  for (const o of stored) {
    if (kept.has(o.id)) continue;
    const key = slot(
      o.recurring_id,
      isCredit(billOf.get(o.recurring_id)!, o.amount_cents),
      o.due_date,
    );
    if (!existing.has(key)) existing.set(key, o);
  }
  const inserts: (Wanted & { status: string })[] = [];
  const updates: (Wanted & { status: string; old: StoredOcc })[] = [];
  for (const w of result) {
    const status = occurrenceStatus({
      dueDate: w.due,
      today,
      matchedTransactionId: w.tx,
    });
    const old = existing.get(slot(w.billId, w.credit, w.due));
    if (!old) inserts.push({ ...w, status });
    else {
      kept.add(old.id);
      if (
        old.deleted_at ||
        old.status !== status ||
        old.matched_transaction_id !== w.tx ||
        old.amount_cents !== w.amount ||
        old.category_id !== w.category
      )
        updates.push({ ...w, status, old });
    }
  }

  const remove = db.prepare(
    "UPDATE recurring_occurrences SET deleted_at=?, matched_transaction_id=NULL WHERE id=?",
  );
  const now = new Date().toISOString();
  for (const o of stored)
    if (!o.deleted_at && !kept.has(o.id)) remove.run(now, o.id);
  // Release matches before handing them out again: each is unique.
  const release = db.prepare(
    "UPDATE recurring_occurrences SET matched_transaction_id=NULL WHERE id=?",
  );
  for (const { old, tx } of [...updates, ...writes])
    if (old.matched_transaction_id !== tx) release.run(old.id);
  const save = db.prepare(
    `UPDATE recurring_occurrences SET amount_cents=?, category_id=?, status=?,
     matched_transaction_id=?, deleted_at=NULL WHERE id=?`,
  );
  for (const u of updates)
    save.run(u.amount, u.category, u.status, u.tx, u.old.id);
  for (const { old, status, tx } of writes)
    if (
      old.deleted_at ||
      old.status !== status ||
      old.matched_transaction_id !== tx
    )
      save.run(old.amount_cents, old.category_id, status, tx, old.id);
  const insert = db.prepare(
    `INSERT INTO recurring_occurrences(id,recurring_id,due_date,amount_cents,category_id,status,matched_transaction_id)
     VALUES(?,?,?,?,?,?,?)`,
  );
  for (const w of inserts)
    insert.run(
      randomUUIDv7(),
      w.billId,
      w.due,
      w.amount,
      w.category,
      w.status,
      w.tx,
    );
}

/** The most common non-null category among a bill's charges; latest breaks ties. */
function categoryForCandidate(
  candidate: RecurringCandidate,
  txById: ReadonlyMap<string, RecurringTx>,
): string | null {
  const counts = new Map<string, { count: number; last: number }>();
  for (let i = 0; i < candidate.transactionIds.length; i++) {
    const categoryId =
      txById.get(candidate.transactionIds[i]!)?.categoryId ?? null;
    if (!categoryId) continue;
    const entry = counts.get(categoryId);
    if (entry) {
      entry.count += 1;
      entry.last = i;
    } else {
      counts.set(categoryId, { count: 1, last: i });
    }
  }
  let best: { id: string; count: number; last: number } | null = null;
  for (const [id, { count, last }] of counts) {
    if (
      !best ||
      count > best.count ||
      (count === best.count &&
        (last > best.last || (last === best.last && id < best.id)))
    )
      best = { id, count, last };
  }
  return best?.id ?? null;
}

/** The columns detection owns on a bill nobody has touched. */
function detectedColumns(
  candidate: RecurringCandidate,
  categoryId: string | null,
) {
  return {
    name: candidate.name,
    merchant: candidate.merchant,
    interval: candidate.interval,
    amount_cents: candidate.amountCents,
    category_id: categoryId,
    decision: candidate.confidence === "clear" ? "confirmed" : "suggested",
    anchor_day: candidate.anchorDay,
    anchor_day2: candidate.anchorDay2,
    anchor_date: candidate.anchorDate,
    amount_varies: Number(candidate.varying),
  };
}

/**
 * Pairs bills with candidates that are the same series, one to one, best first.
 * A bill the user touched may have another interval than what is detected.
 */
function sameSeries(
  bills: readonly StoredBill[],
  candidates: readonly RecurringCandidate[],
  matched: ReadonlyMap<string, readonly string[]>,
  touched: boolean,
): Map<RecurringCandidate, StoredBill> {
  const byMerchant = new Map<string, StoredBill[]>();
  for (const bill of bills) {
    const key = merchantKey(bill.merchant ?? "");
    const list = byMerchant.get(key);
    if (list) list.push(bill);
    else byMerchant.set(key, [bill]);
  }
  const pairs = [];
  for (const candidate of candidates) {
    const ids = new Set(candidate.transactionIds);
    for (const bill of byMerchant.get(merchantKey(candidate.merchant)) ?? []) {
      const amount = bill.amount_cents;
      if (amount === null || amount < 0 !== candidate.amountCents < 0) continue;
      const shared = (matched.get(bill.id) ?? []).filter((id) =>
        ids.has(id),
      ).length;
      const diff = Math.abs(amount - candidate.amountCents);
      const loose = bill.amount_varies === 1 || candidate.varying;
      const close = loose
        ? diff <= Math.abs(amount) * 3
        : diff <= Math.max(500, Math.abs(amount) * 0.08);
      const sameInterval = bill.interval === candidate.interval;
      if (!shared && !(close && (touched || sameInterval))) continue;
      const day = Math.abs((bill.anchor_day ?? 0) - (candidate.anchorDay ?? 0));
      pairs.push({ candidate, bill, shared, diff, sameInterval, day });
    }
  }
  pairs.sort(
    (a, b) =>
      b.shared - a.shared ||
      a.diff - b.diff ||
      Number(b.sameInterval) - Number(a.sameInterval) ||
      a.day - b.day ||
      a.bill.id.localeCompare(b.bill.id),
  );
  const result = new Map<RecurringCandidate, StoredBill>();
  const used = new Set<string>();
  for (const { candidate, bill } of pairs) {
    if (result.has(candidate) || used.has(bill.id)) continue;
    result.set(candidate, bill);
    used.add(bill.id);
  }
  return result;
}

/**
 * A new price on a bill the user has not priced takes over after two charges.
 * One charge only raises the flag. True when the amount changed.
 */
function priceCheck(db: Db, bill: StoredBill, priced: boolean): boolean {
  if (bill.amount_cents === null || bill.amount_varies) return false;
  const [latest, prev] = paidAmounts(db, bill.id).reverse();
  if (!latest || !prev || latest.amountCents === bill.amount_cents)
    return false;
  const takes = !priced && latest.amountCents === prev.amountCents;
  if (!takes && prev.amountCents !== bill.amount_cents) return false;
  const amount = takes ? latest.amountCents : bill.amount_cents;
  db.prepare(
    `UPDATE recurrings SET amount_cents=@amount, price_changed=1
     WHERE id=@id AND (price_changed=0 OR amount_cents<>@amount)`,
  ).run({ amount, id: bill.id });
  return takes;
}

function inScope(db: Db, merchants: readonly string[] | undefined) {
  if (!merchants) return bills(db);
  const keys = new Set(merchants.map(merchantKey));
  return bills(db).filter(
    (b) => b.merchant && keys.has(merchantKey(b.merchant)),
  );
}

/** Rebuilds these bills, then takes over any new price the matches show. */
function refresh(
  db: Db,
  merchants: readonly string[] | undefined,
  today: string,
  prefetched?: Prefetched,
) {
  // Expected credits come from other merchants, so those bills always go too.
  const wanted = new Set(inScope(db, merchants).map((b) => b.id));
  const all = () =>
    bills(db).filter(
      (b) =>
        (wanted.has(b.id) || b.expected_credit_cents) &&
        (b.decision !== null || !b.deleted_at || wanted.has(b.id)),
    );
  const scope = all();
  rebuildOccurrences(db, scope, today, prefetched);
  const marks = prefetched?.marks ?? userMarks(db);
  let repriced = false;
  for (const bill of scope) {
    if (bill.decision !== "confirmed" || bill.deleted_at) continue;
    // Detection has already priced a bill nobody touched.
    const priced =
      !marks.rows.has(bill.id) || marks.fields.has(`${bill.id}\0amount_cents`);
    if (priceCheck(db, bill, priced)) repriced = true;
  }
  if (repriced) rebuildOccurrences(db, all(), today, prefetched);
}

/** Charges of a refused bill: at its price, then at a new price on its day. */
function refusedCharges(
  bill: StoredBill,
  amount: number | null,
  transactions: readonly RecurringTx[],
): string[] {
  if (amount === null) return [];
  const own = transactions.filter(
    (t) =>
      merchantKey(t.merchant) === merchantKey(bill.merchant ?? "") &&
      t.amountCents < 0 === amount < 0,
  );
  const at = own.filter((t) => t.amountCents === amount);
  const last = at.reduce((max, t) => (t.date > max ? t.date : max), "");
  if (!last) return [];
  // Another subscription here was already charging before this one changed.
  const others = new Set(
    own.filter((t) => t.date <= last).map((t) => t.amountCents),
  );
  const day = bill.anchor_day;
  const onDay = (date: string) =>
    day !== null &&
    [-1, 0, 1].some(
      (n) =>
        Math.abs(
          daysBetween(date, dueOn(addMonths(date.slice(0, 7), n), day)),
        ) <= 3,
    );
  const later = own.filter(
    (t) =>
      daysBetween(last, t.date) >= 20 &&
      !others.has(t.amountCents) &&
      Math.abs(t.amountCents - amount) <= Math.abs(amount) * 0.6 &&
      onDay(t.date),
  );
  return [...at, ...later].map((t) => t.id);
}

/**
 * Detects again from each merchant's whole history. Bills nobody touched become
 * exactly the result, keeping their row where it is the same series.
 */
function detect(db: Db, today: string, merchants?: readonly string[]) {
  const transactions = loadTransactions(db, merchants);
  const candidates = detectRecurring(
    transactions,
    merchants ? { merchants } : {},
  );
  const txById = new Map(transactions.map((t) => [t.id, t]));
  const marks = userMarks(db);
  const existing = inScope(db, merchants);
  const matched = existing.length
    ? matchedByBill(db)
    : new Map<string, string[]>();
  const touched = new Set(marks.rows);
  if (marks.rows.size > 0) {
    const occurrenceBills = db
      .prepare("SELECT id, recurring_id FROM recurring_occurrences")
      .raw()
      .all() as [string, string][];
    for (const [id, bill] of occurrenceBills)
      if (marks.rows.has(id)) touched.add(bill);
  }
  const refused: Set<string>[] = [];
  // A refused bill has no matches. The charges at its price still tell which
  // series it was, so a later price rise doesn't bring it back.
  for (const bill of existing)
    if (
      touched.has(bill.id) &&
      (bill.decision === "dismissed" || bill.deleted_at)
    ) {
      const ids = [
        ...(matched.get(bill.id) ?? []),
        ...refusedCharges(
          bill,
          marks.amounts.get(bill.id) ?? bill.amount_cents,
          transactions,
        ),
      ];
      matched.set(bill.id, ids);
      // An undone bill has no decision left: nobody refused it.
      if (bill.decision !== null) refused.push(new Set(ids));
    }

  const claimed = sameSeries(
    existing.filter((b) => touched.has(b.id) && b.decision !== null),
    candidates,
    matched,
    true,
  );
  for (const [candidate, bill] of claimed) {
    if (
      bill.decision === "suggested" &&
      !bill.deleted_at &&
      candidate.confidence === "clear"
    )
      if (!marks.fields.has(`${bill.id}\0decision`))
        db.prepare("UPDATE recurrings SET decision='confirmed' WHERE id=?").run(
          bill.id,
        );
    if (!bill.deleted_at && !marks.fields.has(`${bill.id}\0category_id`)) {
      const categoryId = categoryForCandidate(candidate, txById);
      if (bill.category_id !== categoryId)
        db.prepare("UPDATE recurrings SET category_id=? WHERE id=?").run(
          categoryId,
          bill.id,
        );
    }
  }

  const machine = existing.filter((b) => !b.deleted_at && !touched.has(b.id));
  // The old and the new price of a refused bill can be two candidates.
  const rest = candidates.filter(
    (c) =>
      !claimed.has(c) &&
      !refused.some((ids) => c.transactionIds.every((id) => ids.has(id))),
  );
  const reused = sameSeries(machine, rest, matched, false);
  for (const candidate of rest) {
    const columns = detectedColumns(
      candidate,
      categoryForCandidate(candidate, txById),
    );
    const names = Object.keys(columns) as (keyof typeof columns)[];
    const values = names.map((n) => columns[n]);
    const price = Number(Boolean(candidate.priceChange));
    const bill = reused.get(candidate);
    if (!bill)
      db.prepare(
        `INSERT INTO recurrings(id,price_changed,${names.join()}) VALUES(?,?,${names.map(() => "?").join()})`,
      ).run(randomUUIDv7(), price, ...values);
    else if (
      names.some((n) => bill[n] !== columns[n]) ||
      (price === 1 && bill.price_changed === 0)
    )
      db.prepare(
        `UPDATE recurrings SET price_changed=max(price_changed,?), ${names.map((n) => n + "=?").join()} WHERE id=?`,
      ).run(price, ...values, bill.id);
  }
  const kept = new Set([...reused.values()].map((b) => b.id));
  const gone = machine.filter((b) => !kept.has(b.id));
  for (const bill of gone)
    db.prepare(
      "UPDATE recurrings SET deleted_at=?, decision=NULL WHERE id=?",
    ).run(new Date().toISOString(), bill.id);

  // The deleted bills are in scope too, which clears their occurrences.
  refresh(db, merchants, today, {
    transactions,
    merchantKeys: merchants ? new Set(merchants.map(merchantKey)) : null,
    marks,
  });
}

export function detectAll(db: Db, today: string) {
  const run = () => {
    retype(db);
    detect(db, today);
    retype(db);
  };
  if (db.inTransaction) return run();
  return write(db, run);
}

export function detectAfterSync(
  db: Db,
  merchants: readonly string[],
  today: string,
) {
  if (!db.inTransaction)
    throw new Error("detectAfterSync runs in the caller's transaction");
  if (merchants.length) detect(db, today, merchants);
}

/** A derived match gives way to a user's link. */
export function releaseMatch(db: Db, transactionId: string) {
  db.prepare(
    "UPDATE recurring_occurrences SET matched_transaction_id=NULL WHERE matched_transaction_id=?",
  ).run(transactionId);
}

/** After an undo, the decisions are back: derive the rest again. */
export function afterUndo(
  db: Db,
  rows: readonly { entity: string; rowId: string }[],
  removed: ReadonlySet<string>,
  today: string,
) {
  const billOf = db
    .prepare("SELECT recurring_id FROM recurring_occurrences WHERE id=?")
    .pluck();
  const ids = new Set(
    rows.flatMap((r) =>
      r.entity === "recurrings"
        ? [r.rowId]
        : r.entity === "recurring_occurrences"
          ? [billOf.get(r.rowId) as string]
          : [],
    ),
  );
  if (!ids.size) return;
  const changed = [...ids].flatMap((id) => billById(db, id) ?? []);
  const merchants = changed.flatMap((b) => b.merchant ?? []);
  // Taking an added bill back lets detection find its series again.
  if (changed.some((b) => removed.has(b.id))) detect(db, today, merchants);
  else refresh(db, merchants, today);
  retype(db);
}

function priceChangeFrom(
  bill: StoredBill,
  rows: { date: string; amountCents: number }[],
) {
  if (!bill.price_changed || rows.length < 2) return null;
  const latest = rows[rows.length - 1]!;
  let i = rows.length - 1;
  while (i > 0 && rows[i - 1]!.amountCents === latest.amountCents) i -= 1;
  if (i === 0) return null;
  return {
    oldAmountCents: rows[i - 1]!.amountCents,
    newAmountCents: latest.amountCents,
    date: rows[i]!.date,
  };
}

function priceChangeFor(db: Db, bill: StoredBill) {
  if (!bill.price_changed) return null;
  return priceChangeFrom(bill, paidAmounts(db, bill.id));
}

function nextDateOf(db: Db, bill: StoredBill): string | null {
  return (
    (db
      .prepare(
        `SELECT due_date FROM recurring_occurrences
         WHERE recurring_id=? AND deleted_at IS NULL AND status IN ('expected','overdue')
           AND (amount_cents < 0) = ?
         ORDER BY due_date LIMIT 1`,
      )
      .pluck()
      .get(bill.id, Number((bill.amount_cents ?? 0) < 0)) as
      string | undefined) ?? null
  );
}

function toRow(db: Db, bill: StoredBill, today: string): RecurringRow {
  const interval = asInterval(bill.interval);
  const ended = endedOf(db, bill, today);
  const yearly =
    interval && bill.amount_cents !== null
      ? yearlyCostCents(
          interval,
          bill.amount_cents,
          bill.expected_credit_cents ?? 0,
        )
      : null;
  return {
    id: bill.id,
    name: bill.name,
    merchant: bill.merchant,
    interval,
    amountCents: bill.amount_cents,
    expectedCreditCents: bill.expected_credit_cents,
    shareLeftOut: sharesOut(bill),
    categoryId: bill.category_id,
    decision: (bill.decision as RecurringRow["decision"]) ?? null,
    priceChanged: bill.price_changed === 1,
    priceChange: priceChangeFor(db, bill),
    nextDate: ended ? null : nextDateOf(db, bill),
    yearlyCostCents:
      ended || (bill.amount_cents !== null && bill.amount_cents > 0)
        ? null
        : yearly,
    yearlyIncomeCents:
      !ended && interval && bill.amount_cents !== null && bill.amount_cents > 0
        ? yearlyCostCents(interval, bill.amount_cents)
        : null,
    stopped: bill.deleted_at !== null,
    ended,
    varying: bill.amount_varies === 1,
    anchorDay: bill.anchor_day,
    anchorDay2: bill.anchor_day2,
    chargeCategoryId: chargeCategory(db, bill.id),
  };
}

export function listRecurrings(db: Db, page: Page, today: string) {
  const cursor = decodeCursor(page.cursor, "string");
  const after = afterCursor(cursor, "name");
  const rows = db
    .prepare(
      `${BILL_SELECT} WHERE deleted_at IS NULL AND (decision IS NULL OR decision<>'dismissed')` +
        after.sql +
        " ORDER BY name, id LIMIT ?",
    )
    .all(...after.params, page.limit + 1) as StoredBill[];
  const sliced = takePage(rows, page.limit, (row) => row.name);
  return {
    items: sliced.items.map((row) => toRow(db, row, today)),
    nextCursor: sliced.nextCursor,
  };
}

export function getRecurring(db: Db, id: string, today: string) {
  const bill = billById(db, id);
  if (!bill) return null;
  return {
    ...toRow(db, bill, today),
    occurrences: listOccurrences(db, id, today),
    charges: chargesOf(db, bill),
  };
}

const APART: Record<RecurringInterval, string> = {
  weekly: "about a week apart",
  biweekly: "two weeks apart",
  semimonthly: "twice a month",
  monthly: "about a month apart",
  quarterly: "about three months apart",
  yearly: "about a year apart",
};

/** Why detection is asking instead of counting it. */
function reasonFor(interval: RecurringInterval, charges: Charge[]): string {
  const inflow = (charges[0]?.amountCents ?? 0) > 0;
  const same = charges.every((c) => c.amountCents === charges[0]?.amountCents);
  const seen = `${inflow ? "Received" : "Charged"} ${charges.length === 2 ? "twice" : `${charges.length} times`}, ${APART[interval]}`;
  if (!same) return `${seen}, but the amount changes.`;
  return charges.length < 3
    ? `${seen}. Only two so far, so we’re asking.`
    : `${seen}. It may just be a habit.`;
}

/** Every suggestion with why and the charges behind it, in one read. */
export function listSuggestions(db: Db, today: string) {
  const waiting = bills(db).filter(
    (b) => !b.deleted_at && b.decision === "suggested" && b.merchant,
  );
  const merchants = waiting.map((b) => b.merchant!);
  const transactions = waiting.length ? loadTransactions(db, merchants) : [];
  const byId = new Map(transactions.map((t) => [t.id, t]));
  const found = sameSeries(
    waiting,
    waiting.length ? detectRecurring(transactions, { merchants }) : [],
    new Map(),
    true,
  );
  const series = new Map([...found].map(([c, bill]) => [bill.id, c]));
  const category = db
    .prepare("SELECT category_id FROM transactions WHERE id=?")
    .pluck();
  return waiting
    .map((bill) => {
      const ids =
        series.get(bill.id)?.transactionIds ??
        transactions
          .filter(
            (t) =>
              !t.deleted &&
              !t.voided &&
              merchantKey(t.merchant) === merchantKey(bill.merchant!) &&
              fitsAmount(
                t.amountCents,
                bill.amount_cents ?? 0,
                bill.amount_cents ?? 0,
                bill.amount_varies === 1,
              ),
          )
          .map((t) => t.id);
      const charges = ids
        .map((id) => byId.get(id)!)
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((t) => ({
          transactionId: t.id,
          accountId: t.accountId,
          date: t.date,
          amountCents: t.amountCents,
        }));
      const row = toRow(db, bill, today);
      const latest = charges.at(-1);
      return {
        ...row,
        chargeCategoryId: latest
          ? (category.get(latest.transactionId) as string | null)
          : null,
        reason: row.interval ? reasonFor(row.interval, charges) : "",
        charges,
      };
    })
    .sort(
      (a, b) =>
        Math.abs(b.yearlyCostCents ?? b.yearlyIncomeCents ?? 0) -
          Math.abs(a.yearlyCostCents ?? a.yearlyIncomeCents ?? 0) ||
        a.name.localeCompare(b.name),
    );
}

/** A stored row as read: a match to a deleted transaction no longer counts. */
function viewOccurrence(db: Db, o: StoredOcc, today: string): OccurrenceRow {
  const match = liveTx(db, o.matched_transaction_id);
  const matchedTransactionId = match && !match.pending ? match.id : null;
  return {
    id: o.id,
    recurringId: o.recurring_id,
    dueDate: o.due_date,
    amountCents: o.amount_cents,
    categoryId: o.category_id,
    status: occurrenceStatus({
      dueDate: o.due_date,
      today,
      skipped: o.status === "skipped",
      matchedTransactionId,
    }),
    matchedTransactionId,
    credit: o.amount_cents > 0,
  };
}

export function listOccurrences(db: Db, recurringId: string, today: string) {
  return occurrencesOf(db, recurringId).map((o) =>
    viewOccurrence(db, o, today),
  );
}

/** Whether a bill has probably stopped being charged, asked once per bill. */
export function endedBills(db: Db, today: string) {
  const known = new Map<string, boolean>();
  return (id: string): boolean => {
    let ended = known.get(id);
    if (ended === undefined) {
      const bill = billById(db, id);
      known.set(id, (ended = bill ? endedOf(db, bill, today) : false));
    }
    return ended;
  };
}

/** Categories left out of spending, themselves or through their group. */
const leftOutCategories = (db: Db) =>
  new Set(
    db
      .prepare(
        `SELECT c.id FROM categories c JOIN category_groups g ON g.id=c.group_id
 WHERE c.excluded=1 OR g.excluded=1`,
      )
      .pluck()
      .all() as string[],
  );

export function monthRecurring(db: Db, month: string, today: string) {
  const previous = addMonths(month, -1);
  const rows = db
    .prepare(
      `SELECT o.*, r.name FROM recurring_occurrences o
       JOIN recurrings r ON r.id = o.recurring_id
       WHERE o.deleted_at IS NULL AND r.deleted_at IS NULL AND r.decision='confirmed'
       AND o.due_date BETWEEN ? AND ? ORDER BY o.due_date, r.name, o.id`,
    )
    .all(`${previous}-01`, `${month}-31`) as (StoredOcc & { name: string })[];
  type Item = OccurrenceRow & {
    name: string;
    /** Pay and the like. A roommate's share of a bill is not. */
    income: boolean;
    paidCents: number | null;
    paidDate: string | null;
  };
  const ended = endedBills(db, today);
  const leftOut = leftOutCategories(db);
  // A bill's estimate gives way to the charge somebody has scheduled for it.
  const covered = coveredOccurrenceIds(db);
  let stillToComeCents = 0;
  const upcoming: Item[] = [];
  const paid: Item[] = [];
  const overdue: Item[] = [];
  for (const row of rows) {
    if (covered.has(row.id)) continue;
    const view = viewOccurrence(db, row, today);
    const tx = liveTx(db, view.matchedTransactionId);
    const bill = billById(db, row.recurring_id)!;
    const item = {
      ...view,
      name: row.name,
      income: (bill.amount_cents ?? 0) > 0,
      paidCents: tx?.amountCents ?? null,
      paidDate: tx?.date ?? null,
    };
    const { status } = item;
    if (status !== "matched" && ended(bill.id)) continue;
    const dueMonth = monthOf(row.due_date);
    let open = false;
    if (status === "matched" && dueMonth === month) paid.push(item);
    else if (status === "expected" && dueMonth === month) {
      upcoming.push(item);
      open = true;
    } else if (
      status === "overdue" &&
      (dueMonth === month ||
        (dueMonth === previous &&
          month <= monthOf(today) &&
          row.amount_cents < 0))
    ) {
      overdue.push(item);
      open = true;
    }
    // Bills only, less any share expected back. Income is not a bill, and what
    // is left out of spending takes nothing from it: `readSummary` agrees.
    if (open && !item.income && !leftOut.has(row.category_id ?? ""))
      stillToComeCents += row.amount_cents;
  }
  // Charges somebody knows are coming: this month's, what is carried from the
  // last, and every one that is missed, whatever month it was due in.
  const scheduled = listScheduled(db, today).filter((c) => {
    if (c.state === "missed") return true;
    const dueMonth = monthOf(c.dueDate);
    if (c.state === "matched") return dueMonth === month;
    return (
      dueMonth === month || (dueMonth === previous && month <= monthOf(today))
    );
  });
  for (const c of scheduled)
    if (
      c.state !== "matched" &&
      !leftOut.has(c.categoryId ?? "") &&
      (monthOf(c.dueDate) === month ||
        (monthOf(c.dueDate) === previous && month <= monthOf(today)))
    )
      stillToComeCents += c.amountCents;
  return {
    month,
    upcoming,
    paid,
    overdue,
    scheduled,
    stillToComeCents,
    yearly: yearlyTotals(db, today),
  };
}

/** Confirmed bills still running, with their first charge and any price change. */
export function billHistory(db: Db, today: string) {
  return bills(db)
    .filter(
      (b) =>
        !b.deleted_at &&
        b.decision === "confirmed" &&
        (b.amount_cents ?? 0) < 0 &&
        !endedOf(db, b, today),
    )
    .map((b) => {
      const paid = paidAmounts(db, b.id);
      return {
        id: b.id,
        name: b.name,
        merchant: b.merchant,
        interval: asInterval(b.interval),
        first: paid[0] ?? null,
        priceChange: priceChangeFrom(b, paid),
      };
    });
}

export function yearlyTotals(db: Db, today = "9999-12-31") {
  const rows = bills(db).filter(
    (b) =>
      !b.deleted_at && b.decision === "confirmed" && !endedOf(db, b, today),
  );
  const items = [];
  const income = [];
  for (const row of rows) {
    const interval = asInterval(row.interval);
    if (!interval || row.amount_cents === null) continue;
    const yearly = yearlyCostCents(
      interval,
      row.amount_cents,
      row.expected_credit_cents ?? 0,
    );
    if (row.amount_cents < 0)
      items.push({ id: row.id, name: row.name, yearlyCostCents: yearly });
    else income.push({ id: row.id, name: row.name, yearlyIncomeCents: yearly });
  }
  return {
    items,
    totalCents: items.reduce((n, row) => n + row.yearlyCostCents, 0),
    income,
    incomeCents: income.reduce((n, row) => n + row.yearlyIncomeCents, 0),
  };
}

function requireBill(db: Db, id: string): StoredBill {
  const bill = billById(db, id);
  if (!bill) throw new Error("Unknown recurring");
  return bill;
}

export class RecurringError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * One user decision: the logged edit, then the merchant's occurrences rebuilt
 * from what is now stored.
 */
function decide(
  db: Db,
  merchant: string | null,
  today: string,
  changes: Parameters<typeof edit>[2],
  after: (merchants: string[]) => void = (merchants) =>
    refresh(db, merchants, today),
) {
  return write(db, () => {
    const batch = changes.length ? edit(db, { actor: "user" }, changes) : null;
    after(merchant ? [merchant] : []);
    retype(db);
    return batch;
  });
}

function checkDate(date: string) {
  try {
    dayOfMonth(date);
  } catch {
    throw new RecurringError(400, "Bad date");
  }
}

function checkCategory(db: Db, id: string) {
  const known = db
    .prepare("SELECT id FROM categories WHERE id=? AND deleted_at IS NULL")
    .get(id);
  if (!known) throw new RecurringError(404, "Unknown category");
}

const MAX_CENTS = 1_000_000_000_000;

/** A share is money back, so only a bill can have one, and never more than the bill. */
function checkAmounts(amountCents: number, share: number | null) {
  if (
    !Number.isSafeInteger(amountCents) ||
    amountCents === 0 ||
    Math.abs(amountCents) > MAX_CENTS
  )
    throw new RecurringError(400, "Bad amount");
  if (
    share !== null &&
    (!Number.isSafeInteger(share) ||
      share < 0 ||
      share > MAX_CENTS ||
      (share > 0 && (amountCents > 0 || share > Math.abs(amountCents))))
  )
    throw new RecurringError(400, "Bad share");
}

/** Anchors for a phase that next falls on `date`. */
function phase(
  interval: RecurringInterval,
  date: string,
  anchorDay: number | null,
) {
  const day = anchorDay ?? dayOfMonth(date);
  if (interval !== "semimonthly") return { day, day2: null };
  const other = day <= 15 ? day + 15 : day - 15;
  return { day: Math.min(day, other), day2: Math.max(day, other) };
}

/** The next date an interval implies, counted on from the last charge. */
function impliedNext(
  db: Db,
  bill: StoredBill,
  interval: RecurringInterval,
  today: string,
) {
  const from = lastChargeDate(db, bill) ?? today;
  const anchors = phase(interval, from, bill.anchor_day);
  let next = from;
  do
    next = nextDueDate({
      interval,
      after: next,
      anchorDay: anchors.day,
      anchorDay2: anchors.day2,
    });
  while (next < today);
  return next;
}

/** A bank can show a charge days after its date. */
const LATE_DAYS = 10;

/**
 * Splits what was paid at today's price. Another price may have been shared
 * another way, so those charges are left to the user.
 */
function paidShares(
  db: Db,
  bill: StoredBill,
  amount: number | null,
  share: number,
): Mutation[] {
  return occurrencesOf(db, bill.id).flatMap((o) => {
    const tx = liveTx(db, o.matched_transaction_id);
    if (!tx || tx.amountCents !== amount || splitState(db, tx.id).length)
      return [];
    const parts = shareParts(
      { ...tx, categoryId: tx.categoryId ?? null },
      share,
    );
    return parts ? [{ entity: "transactions", rowId: tx.id, parts }] : [];
  });
}

export function updateRecurring(
  db: Db,
  id: string,
  patch: {
    name?: string;
    categoryId?: string | null;
    amountCents?: number;
    interval?: RecurringInterval;
    nextDate?: string;
    expectedCreditCents?: number | null;
    shareLeftOut?: boolean;
  },
  today: string,
) {
  const bill = requireBill(db, id);
  const share =
    patch.expectedCreditCents === undefined
      ? bill.expected_credit_cents
      : patch.expectedCreditCents;
  const leaveOut = !!share && (patch.shareLeftOut ?? sharesOut(bill));
  if (patch.shareLeftOut && !share) throw new RecurringError(400, "Bad share");
  if (patch.nextDate) checkDate(patch.nextDate);
  if (patch.categoryId) checkCategory(db, patch.categoryId);
  if (
    patch.amountCents !== undefined ||
    (patch.expectedCreditCents !== undefined &&
      patch.expectedCreditCents !== null)
  )
    checkAmounts(patch.amountCents ?? bill.amount_cents ?? 0, share);
  const interval = patch.interval ?? asInterval(bill.interval);
  // A new interval without a date still needs a phase that detection keeps.
  const next =
    patch.nextDate ??
    (patch.interval && patch.interval !== bill.interval
      ? impliedNext(db, bill, patch.interval, today)
      : undefined);
  const values: Record<string, string | number | null | undefined> = {
    name: patch.name,
    category_id: patch.categoryId,
    amount_cents: patch.amountCents,
    interval: patch.interval,
    expected_credit_cents: patch.expectedCreditCents,
    share_out_since:
      leaveOut === sharesOut(bill)
        ? undefined
        : leaveOut
          ? addDays(today, -LATE_DAYS)
          : null,
  };
  if (next && interval) {
    const anchors = phase(
      interval,
      next,
      patch.nextDate ? null : bill.anchor_day,
    );
    Object.assign(values, {
      next_date: next,
      anchor_date: next,
      anchor_day: anchors.day,
      anchor_day2: anchors.day2,
    });
  }
  const batch = decide(db, bill.merchant, today, [
    ...Object.entries(values).flatMap(([field, value]) =>
      value === undefined
        ? []
        : [{ entity: "recurrings", rowId: id, field, value }],
    ),
    ...(leaveOut && !sharesOut(bill)
      ? paidShares(db, bill, patch.amountCents ?? bill.amount_cents, share)
      : []),
  ]);
  return { ...getRecurring(db, id, today)!, batch };
}

const billChange = (id: string, field: string, value: string) => ({
  entity: "recurrings",
  rowId: id,
  field,
  value,
});

export function confirmRecurring(db: Db, id: string, today: string) {
  const bill = requireBill(db, id);
  if (bill.decision === "dismissed") throw new RecurringError(409, "Dismissed");
  const batch = decide(db, bill.merchant, today, [
    billChange(id, "decision", "confirmed"),
  ]);
  return { ...getRecurring(db, id, today)!, batch };
}

export function dismissRecurring(db: Db, id: string, today: string) {
  const bill = requireBill(db, id);
  return decide(db, bill.merchant, today, [
    billChange(id, "decision", "dismissed"),
  ]);
}

export function stopRecurring(db: Db, id: string, today: string) {
  const bill = requireBill(db, id);
  return decide(db, bill.merchant, today, [
    billChange(id, "deleted_at", new Date().toISOString()),
  ]);
}

/** Pin an open slot through the same audit trail as a skipped occurrence. */
export function matchOccurrence(
  db: Db,
  id: string,
  transactionId: string,
  today: string,
) {
  return write(db, () => {
    const slot = db
      .prepare(
        `SELECT o.*, r.merchant FROM recurring_occurrences o
      JOIN recurrings r ON r.id=o.recurring_id WHERE o.id=? AND o.deleted_at IS NULL
      AND r.deleted_at IS NULL AND r.decision='confirmed'`,
      )
      .get(id) as (StoredOcc & { merchant: string | null }) | undefined;
    if (!slot) throw new Error("Unknown occurrence");
    const tx = db
      .prepare(
        `SELECT t.pending, t.type, t.user_type AS userType, t.amount_cents AS amountCents FROM transactions t WHERE t.id=? AND t.deleted_at IS NULL AND t.voided=0 AND NOT ${MOVED}`,
      )
      .get(transactionId) as
      | (Pick<TxRow, "pending" | "userType" | "amountCents"> & {
          type: string | null;
        })
      | undefined;
    if (!tx) throw new Error("Unknown transaction");
    if (
      tx.pending ||
      tx.type === "transfer" ||
      tx.userType === "transfer" ||
      Math.sign(tx.amountCents) !== Math.sign(slot.amount_cents)
    )
      throw new RecurringError(409, "Incompatible transaction");
    const current = viewOccurrence(db, slot, today);
    if (current.status === "skipped" || current.matchedTransactionId)
      throw new RecurringError(409, "Occurrence unavailable");
    if (
      db
        .prepare(
          `SELECT 1 FROM recurring_occurrences WHERE matched_transaction_id=? AND deleted_at IS NULL
      UNION ALL SELECT 1 FROM scheduled_charges WHERE matched_transaction_id=? AND deleted_at IS NULL`,
        )
        .get(transactionId, transactionId)
    )
      throw new RecurringError(409, "Already linked");
    const change = { entity: "recurring_occurrences", rowId: id };
    return decide(db, slot.merchant, today, [
      { ...change, field: "status", value: "matched" },
      { ...change, field: "matched_transaction_id", value: transactionId },
    ]);
  });
}

export function skipOccurrence(db: Db, occurrenceId: string, today: string) {
  const merchant = db
    .prepare(
      `SELECT r.merchant FROM recurring_occurrences o JOIN recurrings r ON r.id=o.recurring_id
       WHERE o.id=? AND o.deleted_at IS NULL`,
    )
    .pluck()
    .get(occurrenceId) as string | null | undefined;
  if (merchant === undefined) throw new Error("Unknown occurrence");
  const set = (field: string, value: string | null) => ({
    entity: "recurring_occurrences",
    rowId: occurrenceId,
    field,
    value,
  });
  return decide(db, merchant, today, [
    set("status", "skipped"),
    set("matched_transaction_id", null),
  ]);
}

export function addFromTransaction(
  db: Db,
  transactionId: string,
  today: string,
  interval: RecurringInterval = "monthly",
) {
  const tx = db
    .prepare(
      `SELECT id, merchant, amount_cents AS amountCents, category_id AS categoryId, date
       FROM transactions WHERE id=? AND deleted_at IS NULL AND voided=0`,
    )
    .get(transactionId) as
    | {
        id: string;
        merchant: string;
        amountCents: number;
        categoryId: string | null;
        date: string;
      }
    | undefined;
  if (!tx) throw new Error("Unknown transaction");
  if (!merchantKey(tx.merchant)) throw new RecurringError(400, "Bad name");
  checkAmounts(tx.amountCents, null);
  const id = randomUUIDv7();
  const anchors = phase(interval, tx.date, null);
  const batch = write(db, () => {
    const holder = db
      .prepare(
        "SELECT id FROM recurring_occurrences WHERE matched_transaction_id=? AND deleted_at IS NULL",
      )
      .pluck()
      .get(tx.id) as string | undefined;
    if (holder && userMarks(db).rows.has(holder))
      throw new RecurringError(409, "Already linked");
    releaseMatch(db, tx.id);
    return decide(
      db,
      tx.merchant,
      today,
      [
        {
          entity: "recurrings",
          rowId: id,
          create: {
            name: tx.merchant,
            merchant: tx.merchant,
            interval,
            amount_cents: tx.amountCents,
            category_id: tx.categoryId,
            decision: "confirmed",
            price_changed: 0,
            anchor_day: anchors.day,
            anchor_day2: anchors.day2,
            anchor_date: tx.date,
            amount_varies: 0,
          },
        },
        {
          entity: "recurring_occurrences",
          rowId: randomUUIDv7(),
          create: {
            recurring_id: id,
            due_date: tx.date,
            amount_cents: tx.amountCents,
            category_id: tx.categoryId,
            status: "matched",
            matched_transaction_id: tx.id,
          },
        },
      ],
      // The new bill takes over its series from anything detection had made.
      (merchants) => detect(db, today, merchants),
    );
  });
  return { ...getRecurring(db, id, today)!, batch };
}

/**
 * A bill nothing has charged yet. Its name is the merchant charges will be
 * matched by.
 */
export function addByHand(
  db: Db,
  bill: {
    name: string;
    amountCents: number;
    interval: RecurringInterval;
    nextDate: string;
    categoryId?: string | null;
    expectedCreditCents?: number | null;
  },
  today: string,
) {
  const name = bill.name.trim();
  if (!merchantKey(name)) throw new RecurringError(400, "Bad name");
  checkDate(bill.nextDate);
  if (bill.categoryId) checkCategory(db, bill.categoryId);
  checkAmounts(bill.amountCents, bill.expectedCreditCents ?? null);
  const id = randomUUIDv7();
  const anchors = phase(bill.interval, bill.nextDate, null);
  const batch = decide(
    db,
    name,
    today,
    [
      {
        entity: "recurrings",
        rowId: id,
        create: {
          name,
          merchant: name,
          interval: bill.interval,
          amount_cents: bill.amountCents,
          expected_credit_cents: bill.expectedCreditCents ?? null,
          category_id: bill.categoryId ?? null,
          decision: "confirmed",
          price_changed: 0,
          anchor_day: anchors.day,
          anchor_day2: anchors.day2,
          anchor_date: bill.nextDate,
          next_date: bill.nextDate,
          amount_varies: 0,
        },
      },
    ],
    (merchants) => detect(db, today, merchants),
  );
  return { ...getRecurring(db, id, today)!, batch };
}

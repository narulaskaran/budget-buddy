// Scheduled charges: reading them, matching them to what the bank shows, and
// saying which are missed. A person's or agent's changes to them are in
// scheduled-edits.ts, which logs them. What is derived here is not logged, like
// the matching of bills, and gives the same answer when run again.
import {
  addDays,
  billReach,
  coveredOccurrences,
  daysBetween,
  matchScheduled,
  possibleMatches,
  scheduledState,
  SCHEDULED_EARLY_DAYS,
  SCHEDULED_LATE_DAYS,
  type PossibleMatch,
  type ScheduledCandidate,
  type ScheduledState,
  type ScheduledStatus,
  type RecurringInterval,
} from "@budget-buddy/domain";
import type { Db } from "./database.ts";
import { MOVED } from "./payment-sql.ts";

export type StoredScheduled = {
  id: string;
  merchant: string;
  amount_cents: number;
  due_date: string;
  account_id: string | null;
  category_id: string | null;
  recurring_id: string | null;
  note: string | null;
  status: ScheduledStatus;
  matched_transaction_id: string | null;
};

const SELECT = `SELECT id, merchant, amount_cents, due_date, account_id, category_id,
  recurring_id, note, status, matched_transaction_id FROM scheduled_charges`;

/**
 * The ledger's own test of a row that counts: not deleted, voided or replaced.
 * A line that only moved Venmo's money is no charge: the payment itself is.
 */
const ACTIVE = `(NOT ${MOVED} AND t.deleted_at IS NULL AND t.voided=0 AND NOT (t.pending=1 AND EXISTS(
 SELECT 1 FROM transactions p WHERE p.pending_transaction_id=t.id
 AND p.deleted_at IS NULL AND p.voided=0 AND p.pending=0)))`;

/** Every live charge, soonest first. */
export function storedScheduled(db: Db): StoredScheduled[] {
  return db
    .prepare(`${SELECT} WHERE deleted_at IS NULL ORDER BY due_date, id`)
    .all() as StoredScheduled[];
}

export function storedScheduledById(
  db: Db,
  id: string,
): StoredScheduled | undefined {
  return db.prepare(`${SELECT} WHERE id=? AND deleted_at IS NULL`).get(id) as
    StoredScheduled | undefined;
}

/** Transactions that scheduled charges have matched: no bill may take them. */
export function scheduledTaken(db: Db): string[] {
  return db
    .prepare(
      `SELECT matched_transaction_id FROM scheduled_charges
       WHERE deleted_at IS NULL AND status='matched'
         AND matched_transaction_id IS NOT NULL`,
    )
    .pluck()
    .all() as string[];
}

type TxRow = {
  id: string;
  accountId: string;
  date: string;
  amountCents: number;
  merchant: string;
  description: string | null;
};

const TX_COLUMNS = `SELECT t.id, t.account_id AS accountId, t.date,
  t.amount_cents AS amountCents, t.merchant, t.description FROM transactions t`;

const asCandidate = (t: TxRow): ScheduledCandidate => ({
  id: t.id,
  accountId: t.accountId,
  date: t.date,
  amountCents: t.amountCents,
  merchant: t.merchant,
  ...(t.description ? { description: t.description } : {}),
});

/**
 * Matches what is unmatched, and lets go of a match whose transaction has gone
 * (removed by the bank, voided). A transaction that a bill's payment or another
 * charge already holds is not offered. Returns how many charges it changed.
 */
export function reconcileScheduled(db: Db): number {
  const rows = storedScheduled(db).filter((r) => r.status !== "skipped");
  if (!rows.length) return 0;
  let changed = 0;
  const present = new Set(
    db
      .prepare(
        `SELECT t.id FROM transactions t WHERE ${ACTIVE}
         AND t.id IN (SELECT value FROM json_each(?))`,
      )
      .pluck()
      .all(
        JSON.stringify(
          rows.flatMap((r) =>
            r.matched_transaction_id ? [r.matched_transaction_id] : [],
          ),
        ),
      ) as string[],
  );
  const release = db.prepare(
    "UPDATE scheduled_charges SET matched_transaction_id=NULL, status='expected' WHERE id=?",
  );
  const open: StoredScheduled[] = [];
  for (const r of rows) {
    if (r.matched_transaction_id && present.has(r.matched_transaction_id))
      continue;
    if (r.matched_transaction_id) {
      release.run(r.id);
      changed += 1;
    }
    open.push(r);
  }
  if (!open.length) return changed;
  const dues = open.map((r) => r.due_date).sort();
  const candidates = db
    .prepare(
      `${TX_COLUMNS}
       WHERE ${ACTIVE} AND t.amount_cents<0 AND t.date BETWEEN ? AND ?
         AND t.id NOT IN (SELECT matched_transaction_id FROM recurring_occurrences
           WHERE deleted_at IS NULL AND matched_transaction_id IS NOT NULL)
         AND t.id NOT IN (SELECT matched_transaction_id FROM scheduled_charges
           WHERE deleted_at IS NULL AND matched_transaction_id IS NOT NULL)
       ORDER BY t.date, t.id`,
    )
    .all(
      addDays(dues[0]!, -SCHEDULED_EARLY_DAYS),
      addDays(dues.at(-1)!, SCHEDULED_LATE_DAYS),
    ) as TxRow[];
  const pairs = matchScheduled(
    open.map((r) => ({
      id: r.id,
      merchant: r.merchant,
      amountCents: r.amount_cents,
      dueDate: r.due_date,
      accountId: r.account_id,
    })),
    candidates.map(asCandidate),
  );
  const take = db.prepare(
    "UPDATE scheduled_charges SET matched_transaction_id=?, status='matched' WHERE id=?",
  );
  for (const p of pairs) {
    take.run(p.transactionId, p.chargeId);
    changed += 1;
  }
  return changed;
}

/**
 * After an undo, a match that was made for what the charge said before is let
 * go, and looked for again. One that a person chose is theirs, and stays.
 */
export function rematchAfterUndo(db: Db, ids: ReadonlySet<string>) {
  const chosen = db
    .prepare(
      `SELECT after FROM audit_log WHERE entity='scheduled_charges' AND row_id=?
        AND field='matched_transaction_id' ORDER BY rowid DESC LIMIT 1`,
    )
    .pluck();
  const release = db.prepare(
    "UPDATE scheduled_charges SET matched_transaction_id=NULL, status='expected' WHERE id=?",
  );
  for (const r of storedScheduled(db)) {
    if (!ids.has(r.id) || !r.matched_transaction_id) continue;
    const said = chosen.get(r.id) as string | null | undefined;
    if (said && said.includes(r.matched_transaction_id)) continue;
    release.run(r.id);
  }
  reconcileScheduled(db);
}

type BillRow = {
  id: string;
  name: string;
  interval: RecurringInterval | null;
};

/** Live confirmed bills that charges may stand in for. */
export function liveBills(db: Db): BillRow[] {
  return db
    .prepare(
      `SELECT id, name, interval FROM recurrings
       WHERE deleted_at IS NULL AND decision='confirmed' AND amount_cents<0
       ORDER BY name, id`,
    )
    .all() as BillRow[];
}

/**
 * The occurrences of bills that a scheduled charge stands in for: they are
 * neither expected nor overdue, because the charge says what is coming. They
 * stay covered after the charge is matched, and are let go if it is cancelled.
 */
export function coveredOccurrenceIds(db: Db): Set<string> {
  const charges = storedScheduled(db).filter(
    (r) => r.status !== "skipped" && r.recurring_id,
  );
  if (!charges.length) return new Set();
  const ids = JSON.stringify([...new Set(charges.map((r) => r.recurring_id))]);
  const bills = new Map(
    (
      db
        .prepare(
          `SELECT id, interval FROM recurrings
           WHERE id IN (SELECT value FROM json_each(?)) AND deleted_at IS NULL`,
        )
        .all(ids) as { id: string; interval: RecurringInterval | null }[]
    ).map((b) => [b.id, b.interval]),
  );
  const occurrences = db
    .prepare(
      `SELECT id, recurring_id AS recurringId, due_date AS dueDate
       FROM recurring_occurrences
       WHERE deleted_at IS NULL AND status<>'skipped'
         AND matched_transaction_id IS NULL AND amount_cents<0
         AND recurring_id IN (SELECT value FROM json_each(?))`,
    )
    .all(ids) as { id: string; recurringId: string; dueDate: string }[];
  return coveredOccurrences(
    charges.flatMap((r) => {
      const interval = bills.get(r.recurring_id!);
      return interval
        ? [
            {
              id: r.id,
              dueDate: r.due_date,
              recurringId: r.recurring_id!,
              reach: billReach(interval),
            },
          ]
        : [];
    }),
    occurrences,
  );
}

export type ScheduledView = {
  id: string;
  merchant: string;
  /** Negative. */
  amountCents: number;
  dueDate: string;
  state: ScheduledState;
  accountId: string | null;
  categoryId: string | null;
  note: string | null;
  /** The bill this stands in for, when it is one. */
  recurringId: string | null;
  billName: string | null;
  /** What the bank showed, once it did. */
  matched: {
    transactionId: string;
    date: string;
    amountCents: number;
    merchant: string;
  } | null;
  /** Days past its date, for a charge that is missed. */
  daysLate: number | null;
  /** Transactions a person might pick, for a charge not yet matched. */
  possible: (PossibleMatch & {
    date: string;
    amountCents: number;
    merchant: string;
  })[];
};

export type ListOptions = {
  /** Only these states. Cancelled charges are left out unless named. */
  states?: readonly ScheduledState[];
  limit?: number;
};

/** Charges, soonest first, each with where it stands today. */
export function listScheduled(
  db: Db,
  today: string,
  options: ListOptions = {},
): ScheduledView[] {
  const rows = storedScheduled(db);
  if (!rows.length) return [];
  const billName = new Map(
    (
      db
        .prepare("SELECT id, name FROM recurrings WHERE deleted_at IS NULL")
        .all() as { id: string; name: string }[]
    ).map((b) => [b.id, b.name]),
  );
  const matchedIds = rows.flatMap((r) =>
    r.matched_transaction_id ? [r.matched_transaction_id] : [],
  );
  const matched = new Map(
    (
      db
        .prepare(
          `${TX_COLUMNS} WHERE t.pending=0 AND t.id IN (SELECT value FROM json_each(?))`,
        )
        .all(JSON.stringify(matchedIds)) as TxRow[]
    ).map((t) => [t.id, t]),
  );
  const states = options.states ? new Set(options.states) : null;
  const want = rows
    .map((r) => {
      const tx = r.matched_transaction_id
        ? matched.get(r.matched_transaction_id)
        : undefined;
      return {
        r,
        tx,
        state: scheduledState({
          dueDate: r.due_date,
          today,
          status: r.status,
          matched: Boolean(tx),
        }),
      };
    })
    .filter(({ state }) =>
      states ? states.has(state) : state !== "cancelled",
    );
  const shown = options.limit ? want.slice(0, options.limit) : want;
  const unmatched = shown.filter(
    ({ state }) => state === "expected" || state === "missed",
  );
  let pool: TxRow[] = [];
  if (unmatched.length) {
    const dues = unmatched.map(({ r }) => r.due_date).sort();
    pool = db
      .prepare(
        `${TX_COLUMNS}
         WHERE ${ACTIVE} AND t.amount_cents<0 AND t.date BETWEEN ? AND ?
           AND t.id NOT IN (SELECT matched_transaction_id FROM scheduled_charges
             WHERE deleted_at IS NULL AND matched_transaction_id IS NOT NULL)
         ORDER BY t.date, t.id`,
      )
      .all(addDays(dues[0]!, -7), addDays(dues.at(-1)!, 45)) as TxRow[];
  }
  const byId = new Map(pool.map((t) => [t.id, t]));
  return shown.map(({ r, tx, state }): ScheduledView => {
    const possible =
      state === "missed" || state === "expected"
        ? possibleMatches(
            {
              id: r.id,
              merchant: r.merchant,
              amountCents: r.amount_cents,
              dueDate: r.due_date,
              accountId: r.account_id,
            },
            pool.map(asCandidate),
          ).flatMap((p) => {
            const t = byId.get(p.transactionId);
            return t
              ? [
                  {
                    ...p,
                    date: t.date,
                    amountCents: t.amountCents,
                    merchant: t.merchant,
                  },
                ]
              : [];
          })
        : [];
    return {
      id: r.id,
      merchant: r.merchant,
      amountCents: r.amount_cents,
      dueDate: r.due_date,
      state,
      accountId: r.account_id,
      categoryId: r.category_id,
      note: r.note,
      recurringId: r.recurring_id,
      billName: r.recurring_id ? (billName.get(r.recurring_id) ?? null) : null,
      matched: tx
        ? {
            transactionId: tx.id,
            date: tx.date,
            amountCents: tx.amountCents,
            merchant: tx.merchant,
          }
        : null,
      daysLate: state === "missed" ? daysBetween(r.due_date, today) : null,
      possible,
    };
  });
}

/** Charges that are past their date and grace, with nothing from the bank. */
export function missedCharges(db: Db, today: string): ScheduledView[] {
  return listScheduled(db, today, { states: ["missed"] });
}

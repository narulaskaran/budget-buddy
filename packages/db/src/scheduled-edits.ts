// What a person or an agent can do with scheduled charges: schedule one, change
// it, take it back, or say which transaction it was. Each is logged, so that it
// can be undone. Matching by itself is in scheduled.ts.
import { randomUUIDv7 } from "node:crypto";
import { daysBetween, merchantsAlike } from "@budget-buddy/domain";
import { edit, type Actor } from "./audit.ts";
import { write, type Db } from "./database.ts";
import { MOVED } from "./payment-sql.ts";
import { releaseMatch } from "./recurring.ts";
import {
  liveBills,
  listScheduled,
  reconcileScheduled,
  storedScheduled,
  storedScheduledById,
  type ScheduledView,
} from "./scheduled.ts";
import { retype } from "./typing.ts";

export class ScheduledError extends Error {
  status: number;
  /** The charge a refusal is about, when there is one. */
  id?: string;
  constructor(status: number, message: string, id?: string) {
    super(message);
    this.status = status;
    if (id) this.id = id;
  }
}

/** A date this far back may still be announced late, and a year ahead is the most. */
const MOST_DAYS_BACK = 14;
const MOST_DAYS_AHEAD = 366;
const MAX_CENTS = 1_000_000_000_000;
/** Another charge from the merchant this close is the same one, changed. */
const SAME_CHARGE_DAYS = 7;

export type ScheduleInput = {
  merchant: string;
  /** What will be charged: positive. */
  amountCents: number;
  dueDate: string;
  accountId?: string | null;
  categoryId?: string | null;
  /** The bill it is the charge of. Without one, a bill with the same name is used. */
  recurringId?: string | null;
  note?: string | null;
};

function checkAmount(amountCents: number) {
  if (
    !Number.isSafeInteger(amountCents) ||
    amountCents <= 0 ||
    amountCents > MAX_CENTS
  )
    throw new ScheduledError(
      400,
      "The amount is what will be charged, in whole cents and more than zero.",
    );
}

function checkDate(date: string, today: string) {
  let days: number;
  try {
    days = daysBetween(today, date);
  } catch {
    throw new ScheduledError(400, "The date is not a calendar date.");
  }
  if (days < -MOST_DAYS_BACK)
    throw new ScheduledError(
      400,
      `That date is more than ${MOST_DAYS_BACK} days ago. If the charge has already reached the bank there is nothing to schedule.`,
    );
  if (days > MOST_DAYS_AHEAD)
    throw new ScheduledError(400, "That date is more than a year away.");
}

function checkMerchant(merchant: string) {
  const name = merchant.trim().replace(/\s+/g, " ");
  if (!name || name.length > 200 || !merchantsAlike(name, name))
    throw new ScheduledError(
      400,
      "Name the merchant as the bank shows it, in 1 to 200 characters.",
    );
  return name;
}

function checkNote(note: string | null | undefined) {
  if (note == null) return null;
  const text = note.trim();
  if (text.length > 1000)
    throw new ScheduledError(400, "A note has at most 1000 characters.");
  return text || null;
}

function checkRefs(
  db: Db,
  input: { accountId?: string | null; categoryId?: string | null },
) {
  if (
    input.accountId &&
    !db
      .prepare("SELECT 1 FROM accounts WHERE id=? AND deleted_at IS NULL")
      .get(input.accountId)
  )
    throw new ScheduledError(404, "Unknown account.");
  if (
    input.categoryId &&
    !db
      .prepare("SELECT 1 FROM categories WHERE id=? AND deleted_at IS NULL")
      .get(input.categoryId)
  )
    throw new ScheduledError(404, "Unknown category.");
}

/** The bill a charge stands in for: the one named, or the only one it is called. */
function billFor(db: Db, merchant: string, given: string | null | undefined) {
  const bills = liveBills(db);
  if (given) {
    const bill = bills.find((b) => b.id === given);
    if (!bill)
      throw new ScheduledError(
        404,
        "Unknown bill. Only a bill that is still running and costs money can be named.",
      );
    return bill.id;
  }
  const named = bills.filter((b) => merchantsAlike(b.name, merchant));
  return named.length === 1 ? named[0]!.id : null;
}

/** Another charge from the merchant near a date is most likely the same one. */
const nearby = (db: Db, merchant: string, dueDate: string) =>
  storedScheduled(db).filter(
    (r) =>
      r.status !== "skipped" &&
      merchantsAlike(r.merchant, merchant) &&
      Math.abs(daysBetween(r.due_date, dueDate)) <= SAME_CHARGE_DAYS,
  );

function refuseSecond(other: {
  id: string;
  merchant: string;
  due_date: string;
}) {
  throw new ScheduledError(
    409,
    `${other.merchant} is already scheduled for ${other.due_date}. Change that one instead of adding another.`,
    other.id,
  );
}

function read(db: Db, id: string, today: string): ScheduledView {
  const view = listScheduled(db, today, {
    states: ["expected", "missed", "matched", "cancelled"],
  }).find((v) => v.id === id);
  if (!view) throw new ScheduledError(404, "Unknown scheduled charge.");
  return view;
}

export function getScheduled(db: Db, id: string, today: string) {
  return read(db, id, today);
}

export type Scheduled = {
  charge: ScheduledView;
  /** The change to undo it with, when something was changed. */
  batch: string | null;
  /** True when the same charge was already scheduled. */
  already: boolean;
};

export function scheduleCharge(
  db: Db,
  input: ScheduleInput,
  who: Actor,
  today: string,
): Scheduled {
  const merchant = checkMerchant(input.merchant);
  checkAmount(input.amountCents);
  checkDate(input.dueDate, today);
  checkRefs(db, input);
  const note = checkNote(input.note);
  return write(db, () => {
    const amount = -input.amountCents;
    const near = nearby(db, merchant, input.dueDate);
    const same = near.find(
      (r) => r.amount_cents === amount && r.due_date === input.dueDate,
    );
    if (same)
      return { charge: read(db, same.id, today), batch: null, already: true };
    const other = near.find((r) => !r.matched_transaction_id);
    if (other) refuseSecond(other);
    const recurringId = billFor(db, merchant, input.recurringId);
    const id = randomUUIDv7();
    const batch = edit(db, who, [
      {
        entity: "scheduled_charges",
        rowId: id,
        create: {
          merchant,
          amount_cents: amount,
          due_date: input.dueDate,
          account_id: input.accountId ?? null,
          category_id: input.categoryId ?? null,
          recurring_id: recurringId,
          note,
          status: "expected",
        },
      },
    ]);
    reconcileScheduled(db);
    retype(db);
    return { charge: read(db, id, today), batch, already: false };
  });
}

export type ScheduledPatch = {
  merchant?: string;
  amountCents?: number;
  dueDate?: string;
  accountId?: string | null;
  categoryId?: string | null;
  note?: string | null;
};

function open(db: Db, id: string) {
  const row = storedScheduledById(db, id);
  if (!row) throw new ScheduledError(404, "Unknown scheduled charge.");
  if (row.status === "skipped")
    throw new ScheduledError(409, "That charge was taken back.");
  return row;
}

export function updateScheduled(
  db: Db,
  id: string,
  patch: ScheduledPatch,
  who: Actor,
  today: string,
): Scheduled {
  return write(db, () => {
    const row = open(db, id);
    const changes: Parameters<typeof edit>[2] = [];
    const set = (field: string, value: string | number | null) =>
      changes.push({ entity: "scheduled_charges", rowId: id, field, value });
    const matched = Boolean(row.matched_transaction_id);
    if (
      matched &&
      (patch.merchant !== undefined ||
        patch.amountCents !== undefined ||
        patch.dueDate !== undefined ||
        patch.accountId !== undefined)
    )
      throw new ScheduledError(
        409,
        "It is already matched to a transaction. Only its category and note can change.",
      );
    if (patch.merchant !== undefined) {
      const merchant = checkMerchant(patch.merchant);
      if (merchant !== row.merchant) {
        set("merchant", merchant);
        // A bill found by the old name goes with it. One that was named stays.
        const bill = liveBills(db).find((b) => b.id === row.recurring_id);
        if (!bill || merchantsAlike(bill.name, row.merchant)) {
          const next = billFor(db, merchant, null);
          if (next !== row.recurring_id) set("recurring_id", next);
        }
      }
    }
    if (patch.amountCents !== undefined) {
      checkAmount(patch.amountCents);
      if (-patch.amountCents !== row.amount_cents)
        set("amount_cents", -patch.amountCents);
    }
    if (patch.dueDate !== undefined) {
      checkDate(patch.dueDate, today);
      if (patch.dueDate !== row.due_date) set("due_date", patch.dueDate);
    }
    if (patch.accountId !== undefined) {
      checkRefs(db, { accountId: patch.accountId });
      if (patch.accountId !== row.account_id)
        set("account_id", patch.accountId);
    }
    if (patch.categoryId !== undefined) {
      checkRefs(db, { categoryId: patch.categoryId });
      if (patch.categoryId !== row.category_id)
        set("category_id", patch.categoryId);
    }
    if (patch.note !== undefined) {
      const note = checkNote(patch.note);
      if (note !== row.note) set("note", note);
    }
    if (
      changes.some(
        (c) => "field" in c && ["merchant", "due_date"].includes(c.field),
      )
    ) {
      const other = nearby(
        db,
        patch.merchant ?? row.merchant,
        patch.dueDate ?? row.due_date,
      ).find((r) => r.id !== id && !r.matched_transaction_id);
      if (other) refuseSecond(other);
    }
    if (!changes.length)
      return { charge: read(db, id, today), batch: null, already: true };
    const batch = edit(db, who, changes);
    reconcileScheduled(db);
    retype(db);
    return { charge: read(db, id, today), batch, already: false };
  });
}

/** Takes a charge back: it no longer counts, and nothing is missed. */
export function cancelScheduled(
  db: Db,
  id: string,
  who: Actor,
  today: string,
): Scheduled {
  return write(db, () => {
    const row = storedScheduledById(db, id);
    if (!row) throw new ScheduledError(404, "Unknown scheduled charge.");
    if (row.status === "skipped")
      return { charge: read(db, id, today), batch: null, already: true };
    if (row.matched_transaction_id)
      throw new ScheduledError(
        409,
        "It already happened: a transaction is matched to it.",
      );
    const batch = edit(db, who, [
      {
        entity: "scheduled_charges",
        rowId: id,
        field: "status",
        value: "skipped",
      },
    ]);
    return { charge: read(db, id, today), batch, already: false };
  });
}

/** Says which transaction a charge turned out to be. */
export function reconcileWith(
  db: Db,
  id: string,
  transactionId: string,
  who: Actor,
  today: string,
): Scheduled {
  return write(db, () => {
    const row = open(db, id);
    if (row.matched_transaction_id === transactionId)
      return { charge: read(db, id, today), batch: null, already: true };
    const tx = db
      .prepare(
        `SELECT t.id, t.amount_cents AS amountCents, ${MOVED} AS moved FROM transactions t
         WHERE t.id=? AND t.deleted_at IS NULL AND t.voided=0`,
      )
      .get(transactionId) as
      { id: string; amountCents: number; moved: number } | undefined;
    if (!tx) throw new ScheduledError(404, "Unknown transaction.");
    if (tx.amountCents >= 0)
      throw new ScheduledError(
        400,
        "Only a charge, money going out, can be matched.",
      );
    if (tx.moved)
      throw new ScheduledError(
        400,
        "That line only moved money for a Venmo payment. Match the payment itself.",
      );
    const holder = db
      .prepare(
        `SELECT id FROM scheduled_charges
         WHERE matched_transaction_id=? AND deleted_at IS NULL`,
      )
      .pluck()
      .get(transactionId) as string | undefined;
    if (holder)
      throw new ScheduledError(
        409,
        "Another scheduled charge is already matched to that transaction.",
        holder,
      );
    const paying = db
      .prepare(
        `SELECT recurring_id FROM recurring_occurrences
         WHERE matched_transaction_id=? AND deleted_at IS NULL`,
      )
      .get(transactionId) as { recurring_id: string } | undefined;
    if (paying && paying.recurring_id !== row.recurring_id)
      throw new ScheduledError(
        409,
        "That transaction is already a payment of a bill. Unlink it there first.",
      );
    if (paying) releaseMatch(db, transactionId);
    const batch = edit(db, who, [
      {
        entity: "scheduled_charges",
        rowId: id,
        field: "matched_transaction_id",
        value: transactionId,
      },
      {
        entity: "scheduled_charges",
        rowId: id,
        field: "status",
        value: "matched",
      },
    ]);
    retype(db);
    return { charge: read(db, id, today), batch, already: false };
  });
}

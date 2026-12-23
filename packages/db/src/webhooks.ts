// What a webhook is told: charges that never arrived and banks that stopped
// answering. An event is saved before it is sent and stays until it is
// delivered, so a restart loses none. Sending is the server's work.
import { randomBytes } from "node:crypto";
import { daysBetween, SCHEDULED_GRACE_DAYS } from "@budget-buddy/domain";
import { durable, write, type Db } from "./database.ts";
import { missedCharges } from "./scheduled.ts";
import { seal, unseal, verifyKey } from "./secrets.ts";

const ROW = "webhook:1";
const MINUTE = 60_000;
/** A bank often fails for a moment. Only one that stays down is worth saying. */
export const BANK_DOWN_MS = 24 * 60 * MINUTE;
/** Waits between tries. The last one repeats for as long as it is still wrong. */
const RETRY_MS = [1, 5, 30, 120, 360].map((minutes) => minutes * MINUTE);

export type WebhookTarget = { url: string; secret: string };
export type WebhookEvent = {
  id: string;
  type: "charge.missed" | "connection.broken";
  createdAt: string;
  data: Record<string, string | number | null>;
};
export type WebhookStatus = {
  shown: string;
  connectedAt: string;
  /** Known of but not delivered, tries that failed included. */
  waiting: number;
  lastSentAt: string | null;
  /** Why the newest failed try failed, while something still waits on it. */
  error: string | null;
};

export function webhookKeys(db: Db, key: Buffer) {
  verifyKey(db, key);
  return {
    /** Another address starts over, and is told what is wrong right now. */
    save(url: string): WebhookTarget {
      const target = {
        url,
        secret: "whsec_" + randomBytes(32).toString("base64"),
      };
      const { origin, pathname } = new URL(url);
      durable(db, () => {
        db.prepare("DELETE FROM webhook_events").run();
        db.prepare(
          "INSERT OR REPLACE INTO webhook(id,shown,ciphertext,connected_at) VALUES(1,?,?,?)",
        ).run(
          origin + pathname,
          seal(key, ROW, JSON.stringify(target)),
          new Date().toISOString(),
        );
      });
      return target;
    },
    read(): WebhookTarget | null {
      const value = db.prepare("SELECT ciphertext FROM webhook").pluck().get();
      return typeof value === "string"
        ? (JSON.parse(unseal(key, ROW, value)) as WebhookTarget)
        : null;
    },
    forget() {
      durable(db, () => {
        db.prepare("DELETE FROM webhook_events").run();
        db.prepare("DELETE FROM webhook").run();
      });
    },
  };
}

export function readWebhook(db: Db): WebhookStatus | null {
  const row = db
    .prepare(
      `SELECT shown, connected_at AS connectedAt,
        (SELECT count(*) FROM webhook_events
          WHERE sent_at IS NULL AND attempts>0) AS waiting,
        (SELECT max(sent_at) FROM webhook_events) AS lastSentAt,
        (SELECT error FROM webhook_events WHERE sent_at IS NULL
          AND error IS NOT NULL ORDER BY due_at DESC, id LIMIT 1) AS error
       FROM webhook`,
    )
    .get() as WebhookStatus | undefined;
  return row ?? null;
}

type Bank = { id: string; name: string | null; error: string | null };
type Wrong = {
  subject: string;
  type: WebhookEvent["type"];
  data: WebhookEvent["data"];
  waitMs: number;
};

/**
 * Whether the banks have been heard from since a charge ran out of time. Until
 * then its silence says nothing about the charge. A charge that names no account
 * could be in any of them.
 */
function bankTold(db: Db, dateOf: (at: Date) => string) {
  const banks = db
    .prepare(
      `SELECT c.id, c.connection_state AS state, s.last_sync_at AS lastSyncAt
       FROM connections c LEFT JOIN sync_cursors s ON s.connection_id=c.id
       WHERE c.deleted_at IS NULL AND c.connection_state IN ('active','broken')`,
    )
    .all() as { id: string; state: string; lastSyncAt: string | null }[];
  const bankOf = db
    .prepare("SELECT connection_id FROM accounts WHERE id=?")
    .pluck();
  return (accountId: string | null, dueDate: string) => {
    const only = accountId ? bankOf.get(accountId) : undefined;
    return banks
      .filter((b) => !accountId || b.id === only)
      .every(
        (b) =>
          b.state === "active" &&
          b.lastSyncAt !== null &&
          daysBetween(dueDate, dateOf(new Date(b.lastSyncAt))) >
            SCHEDULED_GRACE_DAYS,
      );
  };
}

/**
 * Compares what is wrong now with what the webhook knows. New trouble becomes
 * an event, and an event whose trouble has passed is closed, or dropped if it
 * was never sent. Writes only what changed. `dateOf` is the calendar date of a
 * moment where the user lives. Returns the subjects to hold for now: charges
 * whose bank has gone quiet since, so nobody can say they are still missing.
 */
export function noteTrouble(
  db: Db,
  now: number,
  dateOf: (at: Date) => string,
): string[] {
  const today = dateOf(new Date(now));
  const told = bankTold(db, dateOf);
  const missed = missedCharges(db, today);
  const wrong: Wrong[] = missed
    .filter((c) => told(c.accountId, c.dueDate))
    .map((c) => ({
      subject: `charge:${c.id}`,
      type: "charge.missed",
      data: {
        id: c.id,
        merchant: c.merchant,
        amountCents: -c.amountCents,
        dueDate: c.dueDate,
        possibleMatches: c.possible.length,
      },
      waitMs: 0,
    }));
  const banks = db
    .prepare(
      `SELECT id, name, error FROM connections
       WHERE deleted_at IS NULL AND connection_state='broken'`,
    )
    .all() as Bank[];
  for (const bank of banks)
    wrong.push({
      subject: `connection:${bank.id}`,
      type: "connection.broken",
      data: { id: bank.id, name: bank.name, reason: bank.error },
      waitMs: BANK_DOWN_MS,
    });

  const open = new Map(
    (
      db
        .prepare(
          "SELECT id, subject, data, sent_at AS sentAt FROM webhook_events WHERE closed_at IS NULL",
        )
        .all() as {
        id: string;
        subject: string;
        data: string;
        sentAt: string | null;
      }[]
    ).map((e) => [e.subject, e]),
  );
  const at = new Date(now).toISOString();
  const writes: (() => void)[] = [];
  for (const w of wrong) {
    const known = open.get(w.subject);
    const data = JSON.stringify(w.data);
    if (!known)
      writes.push(() =>
        db
          .prepare(
            "INSERT INTO webhook_events(subject,type,data,created_at,due_at) VALUES(?,?,?,?,?)",
          )
          .run(w.subject, w.type, data, at, now + w.waitMs),
      );
    else if (!known.sentAt && known.data !== data)
      writes.push(() =>
        db
          .prepare("UPDATE webhook_events SET data=? WHERE id=?")
          .run(data, known.id),
      );
  }
  // A missed charge whose bank has gone quiet is still missed.
  const still = new Set([
    ...wrong.map((w) => w.subject),
    ...missed.map((c) => `charge:${c.id}`),
  ]);
  for (const [subject, event] of open)
    if (!still.has(subject))
      writes.push(() =>
        event.sentAt
          ? db
              .prepare("UPDATE webhook_events SET closed_at=? WHERE id=?")
              .run(at, event.id)
          : db.prepare("DELETE FROM webhook_events WHERE id=?").run(event.id),
      );
  if (writes.length)
    write(db, () => {
      for (const run of writes) run();
    });
  return missed
    .filter((c) => !told(c.accountId, c.dueDate))
    .map((c) => `charge:${c.id}`);
}

/** What is to be sent now, the oldest first. A failed one is due again later. */
export function nextEvent(
  db: Db,
  now: number,
  held: string[],
): WebhookEvent | null {
  const event = db
    .prepare(
      `SELECT id, type, data, created_at AS createdAt FROM webhook_events
       WHERE sent_at IS NULL AND due_at<=?
         AND subject NOT IN (SELECT value FROM json_each(?))
       ORDER BY created_at, id LIMIT 1`,
    )
    .get(now, JSON.stringify(held)) as
    (Omit<WebhookEvent, "data"> & { data: string }) | undefined;
  return event
    ? { ...event, data: JSON.parse(event.data) as WebhookEvent["data"] }
    : null;
}

export function eventSent(db: Db, id: string, now: number) {
  db.prepare(
    "UPDATE webhook_events SET sent_at=?, attempts=attempts+1, error=NULL WHERE id=?",
  ).run(new Date(now).toISOString(), id);
}

export function eventFailed(db: Db, id: string, error: string, now: number) {
  write(db, () => {
    const attempts = db
      .prepare("SELECT attempts FROM webhook_events WHERE id=?")
      .pluck()
      .get(id) as number | undefined;
    if (attempts === undefined) return;
    const wait = RETRY_MS[Math.min(attempts, RETRY_MS.length - 1)]!;
    db.prepare(
      "UPDATE webhook_events SET attempts=attempts+1, error=?, due_at=? WHERE id=?",
    ).run(error, now + wait, id);
  });
}

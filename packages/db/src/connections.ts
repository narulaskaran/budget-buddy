// Connections, link sessions and the slot counter. Slot rows are only ever
// added. Every step of a link is one durable transaction, so a killed process
// leaves a state that `interrupted` can read.
import { createHash } from "node:crypto";
import { durable, write, type Db } from "./database.ts";
import { credentials, verifyKey } from "./secrets.ts";

export const SLOT_LIMIT = 10;

export type Environment = "mock" | "sandbox" | "production";
export type ConnectionState =
  "active" | "broken" | "disconnected" | "removed" | "unresolved";
export type LinkState =
  "open" | "exchanging" | "complete" | "expired" | "unresolved";

export interface SeenAccount {
  name: string;
  mask: string | null;
}

/** What is known about a session beyond its columns. */
export interface LinkDetails {
  environment: Environment;
  institutionName: string | null;
  accounts: SeenAccount[];
  /** Update mode for an existing Item, which is never exchanged. */
  repair: boolean;
  /** A digest of the public token whose slot is already counted. */
  counted: string | null;
}

export interface Session {
  id: string;
  connectionId: string | null;
  product: "transactions" | "investments";
  state: LinkState;
  expiresAt: string;
  institutionId: string | null;
  details: LinkDetails;
}

export interface Connection {
  id: string;
  environment: Environment;
  institutionId: string | null;
  name: string | null;
  state: ConnectionState;
  error: string | null;
  consentExpiresAt: string | null;
  lastSyncAt: string | null;
  historyComplete: boolean;
  accounts: SeenAccount[];
}

export class LinkBusy extends Error {
  override readonly name = "LinkBusy";
  constructor() {
    super("Another bank link is open. Finish or cancel it first.");
  }
}

/** Sandbox Items use no slot. An Item counts whatever became of it. */
export function slotsUsed(db: Db): number {
  return db
    .prepare(
      `SELECT count(*) FROM connection_slots s
       JOIN connections c ON c.id=s.connection_id
       WHERE c.environment='production'`,
    )
    .pluck()
    .get() as number;
}

export function productionConfirmed(db: Db): boolean {
  return db.prepare("SELECT key_confirmed FROM settings").pluck().get() === 1;
}

export function confirmProduction(db: Db) {
  durable(db, () => {
    db.prepare("UPDATE settings SET key_confirmed=1").run();
  });
}

export function productionLock(db: Db, key: Buffer) {
  return {
    confirmed: () => productionConfirmed(db),
    keyMatches: () => {
      try {
        verifyKey(db, key);
        return true;
      } catch {
        return false;
      }
    },
  };
}

function details(text: string | null): LinkDetails {
  const stored = text ? (JSON.parse(text) as Partial<LinkDetails>) : {};
  return {
    // Unknown counts as production, so a slot is never left uncounted.
    environment: stored.environment ?? "production",
    institutionName: stored.institutionName ?? null,
    accounts: stored.accounts ?? [],
    repair: stored.repair ?? false,
    counted: stored.counted ?? null,
  };
}

const sessionSelect = `SELECT id, connection_id connectionId, product,
  link_state state, expires_at expiresAt, institution_id institutionId, accounts
  FROM link_sessions`;

type SessionRow = Omit<Session, "details"> & { accounts: string | null };

const toSession = ({ accounts, ...row }: SessionRow): Session => ({
  ...row,
  details: details(accounts),
});

export function readSession(db: Db, id: string): Session | null {
  const row = db.prepare(sessionSelect + " WHERE id=?").get(id) as
    SessionRow | undefined;
  return row ? toSession(row) : null;
}

/** The session holding the one link, if it has not run out. */
export function liveSession(db: Db, now: Date): Session | null {
  const row = db
    .prepare(
      sessionSelect +
        ` WHERE link_state='exchanging' OR (link_state='open' AND expires_at>?)`,
    )
    .get(now.toISOString()) as SessionRow | undefined;
  return row ? toSession(row) : null;
}

export function openSession(
  db: Db,
  session: {
    product: Session["product"];
    connectionId: string | null;
    environment: Environment;
    expiresAt: Date;
  },
  now: Date,
): string {
  return write(db, () => {
    // Past its expiry a public token is dead too, so its intent goes with it.
    db.prepare(
      `DELETE FROM exchange_intents WHERE session_id IN
       (SELECT id FROM link_sessions WHERE link_state='open' AND expires_at<=?
        AND coalesce(json_extract(accounts,'$.environment'),'production')=?)`,
    ).run(now.toISOString(), session.environment);
    db.prepare(
      "UPDATE link_sessions SET link_state='expired' WHERE link_state='open' AND expires_at<=?",
    ).run(now.toISOString());
    if (liveSession(db, now)) throw new LinkBusy();
    return db
      .prepare(
        `INSERT INTO link_sessions(connection_id,product,link_state,expires_at,accounts)
         VALUES(?,?,'open',?,?) RETURNING id`,
      )
      .pluck()
      .get(
        session.connectionId,
        session.product,
        session.expiresAt.toISOString(),
        JSON.stringify({
          environment: session.environment,
          repair: session.connectionId !== null,
        }),
      ) as string;
  });
}

/** Ends a session that has not been exchanged, and forgets its public token. */
export function closeSession(db: Db, id: string) {
  write(db, () => {
    const closed = db
      .prepare(
        "UPDATE link_sessions SET link_state='expired' WHERE id=? AND link_state IN ('open','exchanging')",
      )
      .run(id);
    if (closed.changes || readSession(db, id)?.state === "expired")
      db.prepare("DELETE FROM exchange_intents WHERE session_id=?").run(id);
  });
}

/** Step one: the intent, durably, before anything is sent. */
export function recordIntent(
  db: Db,
  key: Buffer,
  session: {
    id: string;
    publicToken: string;
    institutionId: string | null;
    details: LinkDetails;
  },
) {
  credentials(db, key).intent(session.id, session.publicToken, () => {
    // A public token in hand comes first. Another open link gives way, which
    // loses it nothing: it can still be completed later.
    db.prepare("DELETE FROM exchange_intents WHERE session_id=?").run(
      session.id,
    );
    db.prepare(
      "UPDATE link_sessions SET link_state='expired' WHERE link_state='open' AND id<>?",
    ).run(session.id);
    const changed = db
      .prepare(
        `UPDATE link_sessions SET link_state='open', institution_id=?, accounts=?
         WHERE id=? AND link_state IN ('open','expired')`,
      )
      .run(session.institutionId, JSON.stringify(session.details), session.id);
    if (!changed.changes) throw new LinkBusy();
  });
}

/** Step two: from here on, whether Plaid heard us is unknown. */
export function markSent(db: Db, id: string) {
  durable(db, () => {
    db.prepare(
      "UPDATE link_sessions SET link_state='expired' WHERE link_state='open' AND id<>?",
    ).run(id);
    const changed = db
      .prepare(
        "UPDATE link_sessions SET link_state='exchanging' WHERE id=? AND link_state IN ('open','expired')",
      )
      .run(id);
    if (!changed.changes) throw new LinkBusy();
  });
}

/**
 * Plaid has made the Item once Link hands over its public token, so the slot is
 * counted then, before anything else is asked. Until it is exchanged the row
 * says it was not used. A repeat of the same token counts nothing more.
 */
export function countSlot(
  db: Db,
  session: {
    id: string;
    publicToken: string;
    institutionId: string | null;
    details: LinkDetails;
    /** When the public token dies; the session and intent last as long. */
    expiresAt: Date;
  },
) {
  const counted = createHash("sha256")
    .update(session.publicToken)
    .digest("hex");
  durable(db, () => {
    // A public token in hand comes first. Another open link gives way, which
    // loses it nothing: it can still be completed later.
    db.prepare(
      "UPDATE link_sessions SET link_state='expired' WHERE link_state='open' AND id<>?",
    ).run(session.id);
    const stored = readSession(db, session.id);
    if (!stored || stored.details.counted === counted) return;
    const { environment, institutionName } = session.details;
    const id = db.prepare("SELECT uuid7()").pluck().get() as string;
    db.prepare(
      `INSERT INTO connections(id,environment,institution_id,name,connection_state,error)
       VALUES(?,?,?,?,'unresolved',?)`,
    ).run(
      id,
      environment,
      session.institutionId,
      institutionName,
      unusedMessage(institutionName),
    );
    db.prepare(
      "INSERT INTO connection_slots(connection_id,created_at) VALUES(?,?)",
    ).run(id, new Date().toISOString());
    db.prepare(
      "UPDATE link_sessions SET connection_id=?, institution_id=?, accounts=?, expires_at=? WHERE id=?",
    ).run(
      id,
      session.institutionId,
      JSON.stringify({ ...session.details, counted }),
      session.expiresAt.toISOString(),
      session.id,
    );
  });
}

export const unusedMessage = (institution: string | null) =>
  `Opened but not used: signing in to ${institution ?? "a bank"} at Plaid used a slot, ` +
  "and the connection was not finished.";

/** Step three: the token, the slot and the connection, all or none. */
export function commitExchange(
  db: Db,
  key: Buffer,
  sessionId: string,
  exchange: { itemId: string; accessToken: string },
  inside?: () => void,
): string {
  const connectionId = readSession(db, sessionId)?.connectionId;
  if (!connectionId) throw Error("This link has no counted slot");
  credentials(db, key).commit(
    connectionId,
    exchange.accessToken,
    sessionId,
    () => {
      const session = readSession(db, sessionId);
      if (session?.state !== "exchanging")
        throw Error("This link is not being exchanged");
      db.prepare(
        `UPDATE connections SET item_id=?, institution_id=?, name=?,
         connection_state='active', error=NULL WHERE id=?`,
      ).run(
        exchange.itemId,
        session.institutionId,
        session.details.institutionName,
        connectionId,
      );
      db.prepare(
        "UPDATE link_sessions SET link_state='complete' WHERE id=?",
      ).run(sessionId);
      inside?.();
    },
  );
  return connectionId;
}

/**
 * The reply to an exchange never arrived or could not be saved. Its slot is
 * already counted and nothing will try this link again.
 */
export function markUnresolved(
  db: Db,
  sessionId: string,
  explain: (institution: string) => string,
): string | null {
  let id: string | null = null;
  durable(db, () => {
    const session = readSession(db, sessionId);
    if (session?.state !== "exchanging") return;
    id = session.connectionId;
    db.prepare(
      "UPDATE connections SET connection_state='unresolved', error=? WHERE id=?",
    ).run(explain(session.details.institutionName ?? "a bank"), id);
    db.prepare(
      "UPDATE link_sessions SET link_state='unresolved' WHERE id=?",
    ).run(sessionId);
    db.prepare("DELETE FROM exchange_intents WHERE session_id=?").run(
      sessionId,
    );
  });
  return id;
}

/** Links a stopped process left part way. */
export function interrupted(db: Db): { session: Session; sent: boolean }[] {
  const rows = db
    .prepare(
      sessionSelect +
        ` WHERE link_state='exchanging' OR id IN
           (SELECT session_id FROM exchange_intents)`,
    )
    .all() as SessionRow[];
  return rows.map((row) => ({
    session: toSession(row),
    sent: row.state === "exchanging",
  }));
}

export function completeRepair(
  db: Db,
  sessionId: string,
  connectionId: string,
) {
  write(db, () => {
    db.prepare(
      "UPDATE link_sessions SET link_state='complete' WHERE id=? AND link_state IN ('open','expired')",
    ).run(sessionId);
    db.prepare(
      `UPDATE connections SET connection_state='active', error=NULL
       WHERE id=? AND connection_state IN ('active','broken','disconnected')`,
    ).run(connectionId);
  });
}

export function listConnections(db: Db): Connection[] {
  const rows = db
    .prepare(
      `SELECT c.id, c.environment, c.institution_id institutionId, c.name,
        c.connection_state state, c.error, c.consent_expires_at consentExpiresAt,
        s.last_sync_at lastSyncAt, coalesce(s.history_complete,0) historyComplete
       FROM connections c LEFT JOIN sync_cursors s ON s.connection_id=c.id
       WHERE c.deleted_at IS NULL ORDER BY c.id`,
    )
    .all() as (Omit<Connection, "accounts" | "historyComplete"> & {
    historyComplete: number;
  })[];
  const synced = db.prepare(
    `SELECT coalesce(user_name,name,'Account') name, mask FROM accounts
     WHERE connection_id=? AND deleted_at IS NULL ORDER BY id`,
  );
  const linked = db
    .prepare(
      "SELECT accounts FROM link_sessions WHERE connection_id=? ORDER BY id LIMIT 1",
    )
    .pluck();
  return rows.map((row) => {
    const accounts = synced.all(row.id) as SeenAccount[];
    return {
      ...row,
      historyComplete: row.historyComplete === 1,
      // Before the first sync, what Link showed is all there is.
      accounts: accounts.length
        ? accounts
        : details((linked.get(row.id) as string | null) ?? null).accounts,
    };
  });
}

export function readToken(
  db: Db,
  key: Buffer,
  connectionId: string,
): string | null {
  return credentials(db, key).accessToken(connectionId);
}

export function readPublicToken(
  db: Db,
  key: Buffer,
  sessionId: string,
): string | null {
  return credentials(db, key).publicToken(sessionId);
}

export function disconnect(db: Db, connectionId: string) {
  write(db, () => {
    db.prepare(
      `UPDATE connections SET connection_state='disconnected', error=NULL
       WHERE id=? AND connection_state IN ('active','broken','disconnected')`,
    ).run(connectionId);
  });
}

/** The token is destroyed; history and the slot stay. */
export function markRemoved(db: Db, connectionId: string, today: string) {
  durable(db, () => {
    db.prepare("DELETE FROM access_tokens WHERE connection_id=?").run(
      connectionId,
    );
    db.prepare(
      "UPDATE connections SET connection_state='removed', error=NULL WHERE id=?",
    ).run(connectionId);
    db.prepare(
      "UPDATE accounts SET closed_date=? WHERE connection_id=? AND closed_date IS NULL AND deleted_at IS NULL",
    ).run(today, connectionId);
  });
}

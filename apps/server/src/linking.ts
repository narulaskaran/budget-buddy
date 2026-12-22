// Linking, repairing and ending bank connections (SPEC 3.2). A new Item costs
// one of ten slots for life, so the exchange is written down before it is made,
// made once, and never repeated once it may have reached Plaid.
import {
  AccessToken,
  BankError,
  type Connector,
  type PlaidEnvironment,
} from "@budget-buddy/connectors";
import type { Db } from "@budget-buddy/db/database";
import { matchesCode } from "@budget-buddy/db/secrets";
import * as store from "@budget-buddy/db/connections";
import { ApiError } from "./errors.ts";
import type { SyncService } from "./sync.ts";
import { redactSecrets } from "./log.ts";

/** A public token lasts this long. */
export const SESSION_MS = 30 * 60 * 1000;
const WARN_MS = 30 * 24 * 60 * 60 * 1000;
const COMMIT_ATTEMPTS = 12;

export type Product = "bank" | "investment";

export interface LinkResult {
  publicToken?: string;
  institutionId?: string | null;
  institutionName?: string | null;
  accounts?: store.SeenAccount[];
  /** The user has seen the duplicate warning and wants a new slot. */
  confirmDuplicate?: boolean;
}

export type Completion =
  | { status: "linked" | "repaired"; connectionId: string }
  | {
      status: "duplicate";
      duplicate: { connectionId: string; name: string };
      message: string;
    }
  | { status: "unresolved"; connectionId: string; message: string };

/** Named for the tests that stop the process there. */
export type LinkStep =
  "counted" | "intent" | "sent" | "replied" | "committing" | "committed";

export interface LinkingOptions {
  db: Db;
  key: Buffer;
  /** Absent when Plaid is not set up. */
  plaid?: { environment: PlaidEnvironment; connector: Connector };
  sync: SyncService;
  /** Runs once a link's first sync has finished, for the backup. */
  afterLink: () => unknown;
  today: () => string;
  now?: () => number;
  log?: (line: string) => void;
  secrets?: readonly string[];
  onStep?: (step: LinkStep) => void;
  commitRetryMs?: number;
  /** True while switching to demo data, so no new link opens in between. */
  blocked?: () => boolean;
}

export type Linking = ReturnType<typeof createLinking>;

const label = (connection: store.Connection) =>
  connection.name ?? "Unknown bank";

const unresolvedMessage = (institution: string) =>
  `Budget Buddy asked Plaid to finish linking ${institution} and no answer was saved. ` +
  "One of your ten slots may have been used. It will not be linked again by itself. " +
  "Check the Items in your Plaid Dashboard before connecting this bank again.";

/** A counted sign-in that never became a connection. */
const unused = (connection: store.Connection) =>
  connection.state === "unresolved" &&
  connection.error === store.unusedMessage(connection.name);

const same = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

/** The same institution, with an account name or mask in common. */
export function likelyDuplicate(
  seen: LinkResult,
  connections: readonly store.Connection[],
): store.Connection | null {
  const accounts = seen.accounts ?? [];
  return (
    connections.find((connection) => {
      // Neither gives access to anything.
      if (connection.state === "removed" || unused(connection)) return false;
      const institution =
        // Told nothing of the bank, the accounts alone decide.
        (!seen.institutionId && !seen.institutionName) ||
        (seen.institutionId &&
          seen.institutionId === connection.institutionId) ||
        (seen.institutionName &&
          connection.name &&
          same(seen.institutionName, connection.name));
      if (!institution) return false;
      // With nothing to compare, ask.
      if (!accounts.length || !connection.accounts.length) return true;
      return accounts.some((account) =>
        connection.accounts.some(
          (other) =>
            same(account.name, other.name) ||
            (account.mask !== null && account.mask === other.mask),
        ),
      );
    }) ?? null
  );
}

function view(connection: store.Connection, now: number) {
  const expires = connection.consentExpiresAt
    ? Date.parse(connection.consentExpiresAt)
    : null;
  const left = expires === null ? null : expires - now;
  const expired = new BankError("consentExpired").message;
  const login = new BankError("loginNeeded").message;
  let shown: [string, string, "Repair" | "Sync" | "Renew consent" | null];
  if (unused(connection)) shown = ["unused", "Opened but not used", null];
  else if (connection.state === "unresolved")
    shown = ["unresolved", "Unresolved", null];
  else if (connection.state === "removed") shown = ["removed", "Removed", null];
  else if (connection.state === "disconnected")
    shown = ["disconnected", "Disconnected", "Repair"];
  else if (connection.error === expired || (left !== null && left <= 0))
    shown = ["consentExpired", "Consent expired", "Renew consent"];
  else if (connection.error === login)
    shown = ["signInAgain", "Sign in again", "Repair"];
  else if (connection.state === "broken")
    shown = ["error", "Sync problem", "Sync"];
  else if (left !== null && left <= WARN_MS) {
    const days = Math.ceil(left / 86_400_000);
    shown = [
      "consentEnding",
      `Consent ends in ${days} ${days === 1 ? "day" : "days"}`,
      "Renew consent",
    ];
  } else if (!connection.historyComplete)
    shown = ["importing", "Importing history", "Sync"];
  else shown = ["upToDate", "Up to date", "Sync"];
  const [status, state, action] = shown;
  return {
    id: connection.id,
    name: label(connection),
    accounts: connection.accounts.map((account) => account.name),
    last: connection.lastSyncAt,
    state,
    status,
    action,
    environment: connection.environment,
    message: connection.error,
    consentExpiresAt: connection.consentExpiresAt,
  };
}

/** Every bank still on the list, as the screen describes it. */
export const bankViews = (db: Db, now: number) =>
  store
    .listConnections(db)
    .filter((row) => row.state !== "removed")
    .map((row) => view(row, now));

export function createLinking(options: LinkingOptions) {
  const { db, key, plaid, sync } = options;
  const now = options.now ?? Date.now;
  const log = options.log ?? ((line: string) => console.log(line));
  const exchanges = new Set<Promise<unknown>>();
  const followUps = new Set<Promise<unknown>>();
  let stopping = false;

  const note = (event: string, fields: Record<string, unknown> = {}) =>
    log(
      redactSecrets(
        JSON.stringify({ link: event, ...fields }),
        options.secrets ?? [],
      ),
    );
  const describe = (error: unknown) =>
    error instanceof Error ? error.message : "unknown";

  function track<T>(set: Set<Promise<unknown>>, job: Promise<T>): Promise<T> {
    set.add(job);
    const done = () => set.delete(job);
    job.then(done, done);
    return job;
  }

  function ready() {
    if (stopping)
      throw new ApiError(503, "unavailable", "The server is stopping.");
    if (!plaid)
      throw new ApiError(
        503,
        "plaid_missing",
        "Plaid is not set up. Set PLAID_CLIENT_ID, PLAID_SECRET and PLAID_ENV, then restart.",
      );
    if (plaid.environment === "production" && !store.productionConfirmed(db))
      throw new ApiError(
        403,
        "production_locked",
        "Enter your encryption key's check code before linking a real bank.",
      );
    return plaid;
  }

  function slotFree() {
    if (
      plaid?.environment === "production" &&
      store.slotsUsed(db) >= store.SLOT_LIMIT
    )
      throw new ApiError(
        409,
        "no_slots",
        "All ten bank connections have been used. Repair an existing one instead.",
      );
  }

  /** A token only ever goes to the environment that made it. */
  function register(connectionId: string) {
    const row = store
      .listConnections(db)
      .find((found) => found.id === connectionId);
    if (!plaid || row?.environment !== plaid.environment) return;
    const token = store.readToken(db, key, connectionId);
    if (token)
      sync.register(connectionId, {
        connector: plaid.connector,
        token: new AccessToken(token),
      });
  }

  /** The one place that runs after a bank is linked or repaired. */
  function completed(connectionId: string) {
    register(connectionId);
    void track(
      followUps,
      (async () => {
        await sync.sync(connectionId);
        await sync.waitForWrite();
        await options.afterLink();
      })(),
    ).catch((error: unknown) => {
      note("after-link-failed", { detail: describe(error) });
    });
  }

  function find(connectionId: string) {
    const found = store
      .listConnections(db)
      .find((row) => row.id === connectionId);
    if (!found || found.state === "removed")
      throw new ApiError(404, "not_found", "That connection does not exist.");
    return found;
  }

  function usableToken(connection: store.Connection) {
    if (connection.environment !== plaid?.environment)
      throw new ApiError(
        409,
        "wrong_environment",
        `This connection was made with PLAID_ENV=${connection.environment}. Set that to manage it.`,
      );
    const token = store.readToken(db, key, connection.id);
    if (!token)
      throw new ApiError(
        409,
        "no_token",
        "This connection has no saved access to the bank.",
      );
    return new AccessToken(token);
  }

  const banks = () => bankViews(db, now());

  function list() {
    const session = store.liveSession(db, new Date(now()));
    return {
      banks: banks(),
      used: store.slotsUsed(db),
      limit: store.SLOT_LIMIT,
      setup: !plaid
        ? ("missing" as const)
        : plaid.environment === "production" && !store.productionConfirmed(db)
          ? ("locked" as const)
          : ("ready" as const),
      environment: plaid?.environment ?? null,
      session: session && { id: session.id, expiresAt: session.expiresAt },
    };
  }

  function unlock(code: string) {
    if (!matchesCode(key, code.trim().toLowerCase()))
      throw new ApiError(
        400,
        "wrong_code",
        "That code does not match the encryption key in use.",
      );
    store.confirmProduction(db);
  }

  async function open(
    product: store.Session["product"],
    connectionId: string | null,
    start: (connector: Connector, signal: AbortSignal) => Promise<string>,
  ) {
    if (options.blocked?.())
      throw new ApiError(
        409,
        "conflict",
        "Switching to demo data. Try again in a moment.",
      );
    const { environment, connector } = ready();
    let sessionId: string;
    const expiresAt = new Date(now() + SESSION_MS);
    try {
      sessionId = store.openSession(
        db,
        { product, connectionId, environment, expiresAt },
        new Date(now()),
      );
    } catch (error) {
      if (error instanceof store.LinkBusy)
        throw new ApiError(409, "link_open", error.message);
      throw error;
    }
    try {
      const linkToken = await start(connector, new AbortController().signal);
      return { sessionId, linkToken, expiresAt: expiresAt.toISOString() };
    } catch (error) {
      store.closeSession(db, sessionId);
      note("start-failed", { detail: describe(error) });
      throw new ApiError(
        502,
        "bank_error",
        error instanceof BankError
          ? error.message
          : "Plaid could not start the link.",
      );
    }
  }

  async function createSession(product: Product) {
    ready();
    slotFree();
    const session = await open(
      product === "bank" ? "transactions" : "investments",
      null,
      async (connector, signal) =>
        (await connector.startLink(product, signal)).linkToken,
    );
    return { ...session, used: store.slotsUsed(db), existing: banks() };
  }

  async function createRepair(connectionId: string) {
    ready();
    const connection = find(connectionId);
    const token = usableToken(connection);
    return open(
      "transactions",
      connectionId,
      async (connector, signal) =>
        (await connector.startRepair(token, signal)).linkToken,
    );
  }

  function cancel(sessionId: string) {
    const session = store.readSession(db, sessionId);
    if (!session)
      throw new ApiError(404, "not_found", "That link does not exist.");
    if (session.state === "exchanging")
      throw new ApiError(409, "in_progress", "That bank is being linked now.");
    store.closeSession(db, sessionId);
  }

  async function save(
    sessionId: string,
    exchange: { itemId: string; accessToken: string },
  ): Promise<string> {
    for (let attempt = 1; ; attempt++) {
      // A sync may be writing. The token is worth waiting for.
      await sync.waitForWrite();
      try {
        return store.commitExchange(db, key, sessionId, exchange, () =>
          options.onStep?.("committing"),
        );
      } catch (error) {
        if (attempt >= COMMIT_ATTEMPTS) throw error;
        await new Promise((resolve) =>
          setTimeout(resolve, options.commitRetryMs ?? 2000),
        );
      }
    }
  }

  function unresolved(sessionId: string): Completion {
    const id = store.markUnresolved(db, sessionId, unresolvedMessage);
    const connectionId =
      id ?? store.readSession(db, sessionId)?.connectionId ?? "";
    note("unresolved", { connectionId });
    const found = store
      .listConnections(db)
      .find((row) => row.id === connectionId);
    return {
      status: "unresolved",
      connectionId,
      message: found?.error ?? unresolvedMessage("a bank"),
    };
  }

  /** Sends a recorded intent. Nothing calls this for one already sent. */
  async function send(
    sessionId: string,
    publicToken: string,
  ): Promise<Completion> {
    const { connector } = ready();
    store.markSent(db, sessionId);
    options.onStep?.("sent");
    let exchange: { itemId: string; accessToken: string };
    try {
      // No caller can abort it: a reply thrown away is a slot thrown away.
      const reply = await connector.exchange(
        publicToken,
        new AbortController().signal,
      );
      exchange = {
        itemId: reply.itemId,
        accessToken: reply.accessToken.reveal(),
      };
    } catch (error) {
      if (error instanceof BankError && error.noEffect) {
        store.closeSession(db, sessionId);
        note("exchange-refused", { code: error.providerCode });
        throw new ApiError(
          502,
          "exchange_refused",
          `${error.message} No connection was made, but the sign-in has used a slot.`,
        );
      }
      return unresolved(sessionId);
    }
    options.onStep?.("replied");
    let connectionId: string;
    try {
      connectionId = await save(sessionId, exchange);
    } catch (error) {
      note("save-failed", { detail: describe(error) });
      return unresolved(sessionId);
    }
    options.onStep?.("committed");
    note("linked", { connectionId });
    completed(connectionId);
    return { status: "linked", connectionId };
  }

  async function complete(
    sessionId: string,
    result: LinkResult,
  ): Promise<Completion> {
    const session = store.readSession(db, sessionId);
    if (!session)
      throw new ApiError(404, "not_found", "That link does not exist.");
    // A browser that lost our reply asks again and is told the same.
    if (session.state === "complete" && session.connectionId)
      return {
        status: session.details.repair ? "repaired" : "linked",
        connectionId: session.connectionId,
      };
    if (session.state === "unresolved" && session.connectionId) {
      const found = find(session.connectionId);
      return {
        status: "unresolved",
        connectionId: found.id,
        message: found.error ?? unresolvedMessage(label(found)),
      };
    }
    if (session.state === "exchanging")
      throw new ApiError(409, "link_open", new store.LinkBusy().message);
    if (session.details.repair) {
      const { environment } = ready();
      const live = store.liveSession(db, new Date(now()));
      if (live && live.id !== sessionId)
        throw new ApiError(409, "link_open", new store.LinkBusy().message);
      if (session.details.environment !== environment)
        throw new ApiError(
          409,
          "wrong_environment",
          "This link was started with a different PLAID_ENV.",
        );
      if (!session.connectionId)
        throw new ApiError(404, "not_found", "That connection does not exist.");
      store.completeRepair(db, sessionId, session.connectionId);
      completed(session.connectionId);
      return { status: "repaired", connectionId: session.connectionId };
    }
    if (!result.publicToken)
      throw new ApiError(400, "validation_error", "Enter publicToken.");
    if (
      exchanges.size === 0 &&
      store.liveSession(db, new Date(now()))?.state === "exchanging"
    )
      throw new ApiError(409, "link_open", new store.LinkBusy().message);
    // First of all: the Item exists whatever is answered below.
    store.countSlot(db, {
      id: sessionId,
      publicToken: result.publicToken,
      institutionId: result.institutionId ?? null,
      details: {
        environment: session.details.environment,
        institutionName: result.institutionName ?? null,
        accounts: result.accounts ?? [],
        repair: false,
        counted: null,
      },
      expiresAt: new Date(now() + SESSION_MS),
    });
    options.onStep?.("counted");
    // Only now may anything refuse: the slot is on record.
    while (exchanges.size > 0) {
      await Promise.allSettled(exchanges);
      const latest = store.readSession(db, sessionId);
      if (latest?.state === "exchanging")
        throw new ApiError(409, "link_open", new store.LinkBusy().message);
      if (latest?.state === "complete" && latest.connectionId)
        return { status: "linked", connectionId: latest.connectionId };
      if (latest?.state === "unresolved" && latest.connectionId) {
        const found = find(latest.connectionId);
        return {
          status: "unresolved",
          connectionId: found.id,
          message: found.error ?? unresolvedMessage(label(found)),
        };
      }
    }
    const { environment } = ready();
    const counted = store.readSession(db, sessionId)!;
    const live = store.liveSession(db, new Date(now()));
    if (counted.state === "exchanging" || live?.state === "exchanging")
      throw new ApiError(409, "link_open", new store.LinkBusy().message);
    if (counted.details.environment !== environment)
      throw new ApiError(
        409,
        "wrong_environment",
        "This link was started with a different PLAID_ENV.",
      );
    const publicToken = result.publicToken;
    const duplicate =
      !result.confirmDuplicate &&
      likelyDuplicate(
        result,
        store
          .listConnections(db)
          .filter(
            (row) =>
              row.environment === environment &&
              row.id !== counted.connectionId,
          ),
      );
    if (duplicate)
      return {
        status: "duplicate",
        duplicate: { connectionId: duplicate.id, name: label(duplicate) },
        message:
          `You may already have ${label(duplicate)}. This sign-in has already used a slot. ` +
          "Finishing adds a second connection; stopping leaves the slot used.",
      };
    store.recordIntent(db, key, {
      id: sessionId,
      publicToken,
      institutionId: counted.institutionId,
      details: counted.details,
    });
    options.onStep?.("intent");
    return track(exchanges, send(sessionId, publicToken));
  }

  /** What a stopped process left behind. Run once, before serving. */
  async function recover() {
    for (const { session, sent } of store.interrupted(db)) {
      if (sent) {
        unresolved(session.id);
        continue;
      }
      if (session.details.environment !== plaid?.environment) continue;
      if (Date.parse(session.expiresAt) <= now()) {
        store.closeSession(db, session.id);
        note("expired-before-exchange");
        continue;
      }
      const publicToken = store.readPublicToken(db, key, session.id);
      if (!publicToken) continue;
      note("resuming");
      try {
        await track(exchanges, send(session.id, publicToken));
      } catch (error) {
        note("resume-failed", { detail: describe(error) });
      }
    }
  }

  return {
    list,
    unlock,
    createSession,
    createRepair,
    complete,
    cancel,
    recover,

    async disconnect(connectionId: string) {
      const connection = find(connectionId);
      if (connection.state === "unresolved")
        throw new ApiError(
          409,
          "unresolved",
          "This connection never finished linking, so it is not syncing.",
        );
      store.disconnect(db, connectionId);
      await sync.unregister(connectionId);
    },

    /** Ends the Item at Plaid. History stays; the slot is not returned. */
    async remove(connectionId: string, name: string) {
      const connection = find(connectionId);
      if (name.trim() !== label(connection).trim())
        throw new ApiError(
          400,
          "validation_error",
          "Type the connection's name exactly to remove it.",
        );
      // Refused before anything changes, if Plaid cannot be asked.
      const token = store.readToken(db, key, connectionId)
        ? usableToken(connection)
        : null;
      await sync.unregister(connectionId);
      if (token) {
        try {
          await plaid!.connector.remove(token, new AbortController().signal);
        } catch (error) {
          const gone =
            error instanceof BankError &&
            ["ITEM_NOT_FOUND", "INVALID_ACCESS_TOKEN"].includes(
              error.providerCode ?? "",
            );
          if (!gone) {
            if (connection.state !== "disconnected") register(connectionId);
            throw new ApiError(
              502,
              "bank_error",
              error instanceof BankError
                ? error.message
                : "Plaid could not remove the connection.",
            );
          }
        }
      }
      await sync.waitForWrite();
      store.markRemoved(db, connectionId, options.today());
      note("removed", { connectionId });
      return { calledPlaid: token !== null };
    },

    /** Gives every saved token to sync, then finishes interrupted links. */
    async start() {
      for (const row of store.listConnections(db)) {
        if (row.state !== "active" && row.state !== "broken") continue;
        if (row.environment !== plaid?.environment) continue;
        try {
          register(row.id);
        } catch {
          note("token-unreadable", { connectionId: row.id });
        }
      }
      await recover();
    },

    /** Takes no new work and waits for exchanges under way. */
    async stop() {
      stopping = true;
      await Promise.allSettled(exchanges);
    },

    /** Resolves when the work started after a link is done. */
    async idle() {
      await Promise.allSettled(exchanges);
      await Promise.allSettled(followUps);
    },
  };
}

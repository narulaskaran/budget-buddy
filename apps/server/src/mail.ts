// Venmo's emails in the user's own Gmail: signing in, looking for new ones, and
// signing out. An email is read, its facts are kept, and it is let go.
import {
  gmail,
  MailError,
  readVenmo,
  signInAnswer,
  signInQuestion,
  wait,
  type Gmail,
  type MailClient,
  type Wait,
} from "@budget-buddy/connectors";
import type { Db } from "@budget-buddy/db/database";
import {
  firstVenmoLine,
  knownMessages,
  mailFailed,
  mailKeys,
  readMailbox,
  savePayments,
  type NewPayment,
} from "@budget-buddy/db/payments";
import { calendarToday } from "./config.ts";
import { ApiError } from "./errors.ts";

const TICK_MS = 60_000;
/** Payments are seldom, and the bank takes a day to show one. */
const EVERY_MS = 60 * 60_000;
const DAY_MS = 86_400_000;
/** Emails can arrive out of order, so the last while is always looked at again. */
const OVERLAP_MS = 2 * DAY_MS;
/** A transfer to the bank is made of what came in before it. */
const BEFORE_FIRST_LINE_MS = 60 * DAY_MS;
const SIGN_IN_MS = 15 * 60_000;
const AT_ONCE = 5;
/**
 * Gmail lets an app read 100 full emails a minute for each user. The first few
 * go at once, and a long past at 75 a minute.
 */
const UNPACED = 20;
const PACE_MS = 4000;

export interface MailOptions {
  db: Db;
  key: Buffer;
  timeZone: string;
  gmail?: Gmail;
  now?: () => number;
  log?: (line: string) => void;
  wait?: Wait;
  /** Waits for a sync that is writing. */
  waitForWrite?: () => Promise<void>;
}
export type MailService = ReturnType<typeof createMail>;

export function createMail(options: MailOptions) {
  const { db, timeZone } = options;
  const google = options.gmail ?? gmail();
  const now = options.now ?? Date.now;
  const log = options.log ?? ((line: string) => console.log(line));
  const pause = options.wait ?? wait;
  const keys = mailKeys(db, options.key);
  /** Emails looked at that were no payment, so that they are read once. */
  const others = new Set<string>();
  let asked:
    | { client: MailClient; state: string; verifier: string; at: number }
    | undefined;
  let running: Promise<void> | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let abort = new AbortController();
  let triedAt = -Infinity;

  const refused = (error: unknown): never => {
    if (error instanceof MailError)
      throw new ApiError(400, "mail_refused", error.message);
    throw error;
  };

  async function look() {
    const box = readMailbox(db);
    const access = keys.read();
    if (!box || !access) return;
    const { signal } = abort;
    const token = await google.access(signal, access);
    let since = box.readTo === null ? null : box.readTo - OVERLAP_MS;
    if (since === null) {
      const first = firstVenmoLine(db);
      // With no Venmo line there is nothing to explain yet.
      since = (first ? Date.parse(first) : now()) - BEFORE_FIRST_LINE_MS;
    }
    const ids = await google.list(signal, token, since);
    const known = knownMessages(db, ids);
    const fresh = ids.filter((id) => !known.has(id) && !others.has(id));
    const payments: NewPayment[] = [];
    const seen: string[] = [];
    let unsigned = 0;
    let readTo = box.readTo;
    for (let i = 0; i < fresh.length; i += AT_ONCE) {
      if (i >= UNPACED) await pause(PACE_MS, signal);
      for (const mail of await Promise.all(
        fresh
          .slice(i, i + AT_ONCE)
          .map((id) => google.message(signal, token, id)),
      )) {
        if (!mail) continue;
        readTo = Math.max(readTo ?? 0, mail.receivedAt);
        const said = mail.signed ? readVenmo(mail.subject, mail.html) : null;
        if (!said || said.kind === "returned") {
          // Counted once: the last days are looked at again after a restart.
          if (!mail.signed && mail.receivedAt > (box.readTo ?? 0)) unsigned++;
          seen.push(mail.id);
          continue;
        }
        const at = new Date(mail.receivedAt);
        payments.push({
          messageId: mail.id,
          paymentId: said.paymentId,
          kind: said.kind,
          person: said.kind === "cash-out" ? null : said.person,
          note: said.kind === "cash-out" ? null : said.note || null,
          amountCents: said.amountCents,
          from: said.kind === "cash-out" ? "balance" : said.from,
          at: at.toISOString(),
          date: calendarToday(timeZone, at),
        });
      }
    }
    await options.waitForWrite?.();
    // Signed out while the emails were on their way.
    if (signal.aborted) return;
    savePayments(
      db,
      { payments, unsigned, readTo },
      calendarToday(timeZone, new Date(now())),
    );
    for (const id of seen) others.add(id);
  }

  function check(): Promise<void> {
    if (running) return running;
    triedAt = now();
    const { signal } = abort;
    running = look()
      .catch((error: unknown) => {
        if (signal.aborted) return;
        const known = error instanceof MailError;
        // Only the kind of failure: a message could quote an email.
        log(
          JSON.stringify({
            mail: "failed",
            detail: known
              ? error.message
              : error instanceof Error
                ? error.name
                : "unknown",
            ...(known && error.status && { status: error.status }),
          }),
        );
        mailFailed(
          db,
          known ? error.message : "Venmo’s emails could not be read.",
          known && error.signInAgain,
        );
      })
      .finally(() => {
        running = undefined;
      });
    return running;
  }

  function tick() {
    const box = readMailbox(db);
    if (box && !box.signInAgain && now() - triedAt >= EVERY_MS) void check();
  }

  /** Ends a round under way, so that nothing is written after it. */
  async function interrupt() {
    abort.abort();
    await running;
    abort = new AbortController();
  }

  return {
    status: () => ({ mailbox: readMailbox(db), checking: !!running }),
    /** Without a client, the saved one asks again. */
    begin(client?: MailClient) {
      const saved = client ?? keys.read();
      if (!saved)
        throw new ApiError(
          400,
          "mail_refused",
          "Choose the client file from Google first.",
        );
      const { url, state, verifier } = signInQuestion(saved);
      asked = {
        client: { clientId: saved.clientId, clientSecret: saved.clientSecret },
        state,
        verifier,
        at: now(),
      };
      return { url };
    },
    async finish(address: string) {
      const pending = asked;
      if (!pending || now() - pending.at > SIGN_IN_MS)
        throw new ApiError(
          409,
          "conflict",
          "That sign-in has run out. Open the sign-in page again.",
        );
      try {
        const { signal } = abort;
        const code = signInAnswer(address, pending.state);
        const { refreshToken, accessToken } = await google.finish(
          signal,
          pending.client,
          { code, verifier: pending.verifier },
        );
        const mailbox = await google.address(signal, accessToken);
        await interrupt();
        await options.waitForWrite?.();
        keys.save(mailbox, { ...pending.client, refreshToken });
        asked = undefined;
      } catch (error) {
        refused(error);
      }
      others.clear();
      // The first round can take a while; the screen shows it going.
      void check();
    },
    check,
    /** Google is told too, but its silence does not keep the key here. */
    async disconnect() {
      await interrupt();
      asked = undefined;
      let token: string | undefined;
      try {
        token = keys.read()?.refreshToken;
      } catch {
        // A key that can't be read can still be thrown away.
      }
      await options.waitForWrite?.();
      keys.forget();
      others.clear();
      if (!token) return { revoked: false };
      return {
        revoked: await google.revoke(abort.signal, token).catch(() => false),
      };
    },
    start() {
      tick();
      timer = setInterval(tick, TICK_MS);
      timer.unref?.();
    },
    async stop() {
      clearInterval(timer);
      abort.abort();
      await running;
    },
  };
}

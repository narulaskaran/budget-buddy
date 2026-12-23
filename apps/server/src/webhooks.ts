// Tells one address when something goes wrong. Requests are signed the way
// standardwebhooks.com describes, so any library for it can check them.
import { createHmac, randomUUIDv7 } from "node:crypto";
import type { Db } from "@budget-buddy/db/database";
import {
  eventFailed,
  eventSent,
  nextEvent,
  noteTrouble,
  readWebhook,
  webhookKeys,
  type WebhookTarget,
} from "@budget-buddy/db/webhooks";
import { ApiError } from "./errors.ts";

const TICK_MS = 60_000;
const TIMEOUT_MS = 10_000;
/** The rest wait for the next round. */
const AT_ONCE = 20;

export interface WebhookOptions {
  db: Db;
  key: Buffer;
  /** The calendar date of a moment where the user lives. */
  dateOf: (at: Date) => string;
  fetch?: typeof fetch;
  now?: () => number;
  log?: (line: string) => void;
  /** Waits for a sync that is writing. */
  waitForWrite?: () => Promise<void>;
}
export type WebhookService = ReturnType<typeof createWebhooks>;

export function signature(
  secret: string,
  id: string,
  timestamp: number,
  body: string,
) {
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  return (
    "v1," +
    createHmac("sha256", key)
      .update(`${id}.${timestamp}.${body}`)
      .digest("base64")
  );
}

/** An address that can be posted to, or the reason it can't. */
export function checkAddress(address: string): string {
  const refuse = (why: string): never => {
    throw new ApiError(400, "validation_error", "Check the address.", {
      url: why,
    });
  };
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    return refuse("Enter a whole address, starting with http:// or https://.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    refuse("Enter an address that starts with http:// or https://.");
  if (url.username || url.password)
    refuse("Leave the name and password out of the address.");
  url.hash = "";
  return url.href;
}

export function createWebhooks(options: WebhookOptions) {
  const { db } = options;
  const send = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const log = options.log ?? ((line: string) => console.log(line));
  const keys = webhookKeys(db, options.key);
  let timer: ReturnType<typeof setInterval> | undefined;
  let running: Promise<void> | undefined;
  let abort = new AbortController();

  /** Null when it was taken, or why not in words that name no address. */
  async function post(
    target: WebhookTarget,
    event: { id: string; type: string; createdAt: string; data: object },
    signal: AbortSignal,
  ): Promise<string | null> {
    const body = JSON.stringify({
      type: event.type,
      timestamp: event.createdAt,
      data: event.data,
    });
    const timestamp = Math.floor(now() / 1000);
    try {
      const answer = await send(target.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "user-agent": "Budget-Buddy",
          "webhook-id": event.id,
          "webhook-timestamp": String(timestamp),
          "webhook-signature": signature(
            target.secret,
            event.id,
            timestamp,
            body,
          ),
        },
        body,
        // Following one would send the message somewhere nobody chose.
        redirect: "manual",
        signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
      });
      await answer.body?.cancel();
      return answer.ok ? null : `It answered ${answer.status}.`;
    } catch (error) {
      return error instanceof Error && error.name === "TimeoutError"
        ? "It took too long to answer."
        : "It could not be reached.";
    }
  }

  async function round() {
    const { signal } = abort;
    await options.waitForWrite?.();
    if (signal.aborted || !readWebhook(db)) return;
    const target = keys.read();
    if (!target) return;
    for (let sent = 0; sent < AT_ONCE; sent++) {
      // Asked again each time: what waited may have passed during the last one.
      const held = noteTrouble(db, now(), options.dateOf);
      const event = nextEvent(db, now(), held);
      if (!event) return;
      const error = await post(target, event, signal);
      await options.waitForWrite?.();
      // Stopped or removed meanwhile. It goes again later, with the same id.
      if (signal.aborted) return;
      if (error === null) {
        eventSent(db, event.id, now());
        continue;
      }
      eventFailed(db, event.id, error, now());
      log(
        JSON.stringify({ webhook: "failed", type: event.type, detail: error }),
      );
    }
  }

  function check(): Promise<void> {
    running ??= round()
      .catch((error: unknown) => {
        log(
          JSON.stringify({
            webhook: "failed",
            detail: error instanceof Error ? error.name : "unknown",
          }),
        );
      })
      .finally(() => {
        running = undefined;
      });
    return running;
  }

  /** Ends a round under way, so that nothing is written after it. */
  async function interrupt() {
    abort.abort();
    await running;
    abort = new AbortController();
    await options.waitForWrite?.();
  }

  return {
    status: () => readWebhook(db),
    /** The secret is given once, here. */
    async connect(address: string) {
      const url = checkAddress(address);
      await interrupt();
      const { secret } = keys.save(url);
      return { secret };
    },
    async disconnect() {
      await interrupt();
      keys.forget();
    },
    /** Sends a message that means nothing, and says what came of it. */
    async test() {
      const target = keys.read();
      if (!target)
        throw new ApiError(409, "conflict", "There is no webhook to test.");
      const error = await post(
        target,
        {
          id: randomUUIDv7(),
          type: "webhook.test",
          createdAt: new Date(now()).toISOString(),
          data: {},
        },
        abort.signal,
      );
      return { ok: error === null, error };
    },
    check,
    start() {
      void check();
      timer = setInterval(() => void check(), TICK_MS);
      timer.unref?.();
    },
    async stop() {
      clearInterval(timer);
      abort.abort();
      await running;
    },
  };
}

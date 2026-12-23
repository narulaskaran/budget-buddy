// The user's own mailbox, read only and for one sender. Google asks the user,
// in a browser that may be on another machine, so the answer is pasted back.
import { createHash, randomBytes } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { withDeadline } from "./deadline.ts";
import { BankError } from "./errors.ts";

export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
/** Where Google sends the browser. Nothing listens there: the address is copied. */
const REDIRECT = "http://localhost";
const AUTHORIZE = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const REVOKE = "https://oauth2.googleapis.com/revoke";
const API = "https://gmail.googleapis.com/gmail/v1/users/me/";

/** Only this sender is ever searched for. */
const SENDER = "venmo@venmo.com";
const SENDER_DOMAIN = "venmo.com";
const PAGE = 100;

export class MailError extends Error {
  /** Only signing in to Google again helps. */
  signInAgain: boolean;
  /** What Google answered, for the log. None if it didn't. */
  status: number | undefined;
  constructor(message: string, signInAgain = false, status?: number) {
    super(message);
    this.signInAgain = signInAgain;
    this.status = status;
  }
}

export interface MailClient {
  clientId: string;
  clientSecret: string;
}
export interface MailAccess extends MailClient {
  refreshToken: string;
}
export interface VenmoMail {
  id: string;
  /** When Gmail received it, in milliseconds. */
  receivedAt: number;
  /** Venmo signed it, by Gmail's own check. */
  signed: boolean;
  subject: string;
  html: string;
}

const DOWN = "Gmail could not be reached. Budget Buddy will try again.";
/** Google counts by the minute, so together these outlast one. */
const WAITS_MS = [1000, 2000, 4000, 8000, 16_000, 32_000, 64_000];
const AGAIN = "Google no longer accepts this sign-in. Sign in again.";

/** A question for Google's sign-in page, and what is needed to use its answer. */
export function signInQuestion({ clientId }: Pick<MailClient, "clientId">) {
  const state = randomBytes(24).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const url = new URL(AUTHORIZE);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: REDIRECT,
    response_type: "code",
    scope: GMAIL_SCOPE,
    // Asks for a key that lasts, also when this user has agreed before.
    access_type: "offline",
    prompt: "consent",
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  }).toString();
  return { url: url.href, state, verifier };
}

/** The code in the address Google sent the browser to. */
export function signInAnswer(address: string, state: string): string {
  let query: URLSearchParams;
  try {
    query = new URL(address.trim()).searchParams;
  } catch {
    throw new MailError(
      "Copy the whole address from the browser, starting with http://localhost.",
    );
  }
  if (query.get("error"))
    throw new MailError("Google says the sign-in was not allowed. Try again.");
  const code = query.get("code");
  if (!code)
    throw new MailError(
      "That address has no answer from Google in it. Copy the address of the page you ended on.",
    );
  if (query.get("state") !== state)
    throw new MailError(
      "That address is from another sign-in. Open the sign-in page again.",
    );
  return code;
}

interface Part {
  mimeType?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string };
  parts?: Part[];
}

const headersOf = (part: Part | undefined, name: string) =>
  (part?.headers ?? [])
    .filter((h) => h.name.toLowerCase() === name)
    .map((h) => h.value);

function htmlOf(part: Part | undefined): string {
  if (!part) return "";
  if (part.mimeType === "text/html" && part.body?.data)
    return Buffer.from(part.body.data, "base64url").toString("utf8");
  for (const child of part.parts ?? []) {
    const html = htmlOf(child);
    if (html) return html;
  }
  return "";
}

/**
 * Whether Gmail found Venmo's valid signature on it. Only the first result is
 * read: Gmail puts its own on top, and any below came with the email.
 */
export function signedByVenmo(headers: {
  from: readonly string[];
  results: readonly string[];
}): boolean {
  const [from] = headers.from;
  if (headers.from.length !== 1 || !from) return false;
  const sender = /<([^<>]+)>\s*$/.exec(from)?.[1] ?? from;
  if (sender.trim().toLowerCase() !== SENDER) return false;
  // Comments can hold anything, so they go before the parts are told apart.
  const [host, ...checks] = (headers.results[0] ?? "")
    .replace(/\([^()]*\)/g, " ")
    .split(";")
    .map((check) => check.trim().toLowerCase());
  if (host !== "mx.google.com") return false;
  return checks.some((check) => {
    if (!/^dkim=pass(\s|$)/.test(check)) return false;
    const by = /\sheader\.(?:i=\S*@|d=)([a-z0-9.-]+)/.exec(check)?.[1];
    return by === SENDER_DOMAIN || !!by?.endsWith("." + SENDER_DOMAIN);
  });
}

export type Wait = (ms: number, signal: AbortSignal) => Promise<void>;
export const wait: Wait = (ms, signal) => setTimeout(ms, undefined, { signal });

export function gmail(options: { fetch?: typeof fetch; wait?: Wait } = {}) {
  const request = options.fetch ?? fetch;
  const pause = options.wait ?? wait;

  async function call(
    signal: AbortSignal,
    url: string,
    init: RequestInit = {},
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    try {
      return await withDeadline(signal, async (stop) => {
        const response = await request(url, {
          ...init,
          signal: stop,
          redirect: "error",
        });
        const text = await response.text();
        let body: Record<string, unknown> = {};
        try {
          body = JSON.parse(text) as Record<string, unknown>;
        } catch {
          // An error page, or an empty answer. The status says enough.
        }
        return { status: response.status, body };
      });
    } catch (error) {
      if (signal.aborted) throw error;
      // The cause may quote the request, which holds keys.
      if (error instanceof BankError || error instanceof Error)
        throw new MailError(DOWN);
      throw error;
    }
  }

  const post = (signal: AbortSignal, url: string, form: object) =>
    call(signal, url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form as Record<string, string>).toString(),
    });

  /** Tries again after each of the waits if Google is busy or away. */
  async function read(
    signal: AbortSignal,
    token: string,
    path: string,
    waits: readonly number[] = WAITS_MS,
  ): Promise<Record<string, unknown> | null> {
    const [ms, ...later] = waits;
    const again = async () => {
      // Requests refused together should not come back together.
      await pause(ms! + Math.random() * 1000, signal);
      return read(signal, token, path, later);
    };
    let answer: Awaited<ReturnType<typeof call>>;
    try {
      answer = await call(signal, API + path, {
        headers: { authorization: `Bearer ${token}` },
      });
    } catch (error) {
      if (ms === undefined || !(error instanceof MailError)) throw error;
      return again();
    }
    const { status, body } = answer;
    if (status === 200) return body;
    if (status === 401) throw new MailError(AGAIN, true);
    if (status === 404) return null;
    const reason = JSON.stringify(body);
    if (
      ms !== undefined &&
      (status === 429 ||
        status >= 500 ||
        (status === 403 && /rateLimitExceeded/i.test(reason)))
    )
      return again();
    if (status === 403 && /accessNotConfigured|SERVICE_DISABLED/.test(reason))
      throw new MailError(
        "The Gmail API is off in your Google Cloud project. Turn it on there, then try again.",
      );
    if (status === 403 && /insufficient/i.test(reason))
      throw new MailError(
        "Google did not give permission to read email. Sign in again and tick the box for Gmail.",
        true,
      );
    throw new MailError(DOWN, false, status);
  }

  return {
    /** Trades the answer for a key that lasts. */
    async finish(
      signal: AbortSignal,
      client: MailClient,
      answer: { code: string; verifier: string },
    ): Promise<{ refreshToken: string; accessToken: string }> {
      const { status, body } = await post(signal, TOKEN, {
        client_id: client.clientId,
        client_secret: client.clientSecret,
        code: answer.code,
        code_verifier: answer.verifier,
        redirect_uri: REDIRECT,
        grant_type: "authorization_code",
      });
      if (body.error === "invalid_client")
        throw new MailError(
          "Google does not know this client file. Download it again.",
        );
      if (status >= 500) throw new MailError(DOWN);
      const { refresh_token: refreshToken, access_token: accessToken } = body;
      if (
        status !== 200 ||
        typeof refreshToken !== "string" ||
        typeof accessToken !== "string"
      )
        throw new MailError(
          "Google did not accept that answer. It works once and only for a few minutes: open the sign-in page again.",
        );
      if (!String(body.scope).split(" ").includes(GMAIL_SCOPE))
        throw new MailError(
          "Google did not give permission to read email. Sign in again and tick the box for Gmail.",
        );
      return { refreshToken, accessToken };
    },

    /** A key for the next few minutes. */
    async access(signal: AbortSignal, access: MailAccess): Promise<string> {
      const { status, body } = await post(signal, TOKEN, {
        client_id: access.clientId,
        client_secret: access.clientSecret,
        refresh_token: access.refreshToken,
        grant_type: "refresh_token",
      });
      if (status === 200 && typeof body.access_token === "string")
        return body.access_token;
      if (["invalid_grant", "invalid_client"].includes(String(body.error)))
        throw new MailError(AGAIN, true);
      throw new MailError(DOWN, false, status);
    },

    async address(signal: AbortSignal, token: string): Promise<string> {
      const body = await read(signal, token, "profile", []);
      if (typeof body?.emailAddress !== "string") throw new MailError(DOWN);
      return body.emailAddress;
    },

    /** The ids of Venmo's emails since then, in no promised order. */
    async list(
      signal: AbortSignal,
      token: string,
      since: number,
    ): Promise<string[]> {
      const ids: string[] = [];
      let page: string | undefined;
      do {
        const query = new URLSearchParams({
          q: `from:${SENDER} after:${Math.floor(since / 1000)}`,
          maxResults: String(PAGE),
          ...(page && { pageToken: page }),
        });
        const body = await read(signal, token, `messages?${query}`);
        for (const { id } of (body?.messages ?? []) as { id: string }[])
          ids.push(id);
        page = body?.nextPageToken as string | undefined;
      } while (page);
      return ids;
    },

    /** Null for one that has been deleted since. */
    async message(
      signal: AbortSignal,
      token: string,
      id: string,
    ): Promise<VenmoMail | null> {
      const body = await read(
        signal,
        token,
        `messages/${encodeURIComponent(id)}?format=full`,
      );
      if (!body) return null;
      const payload = body.payload as Part | undefined;
      const signed = signedByVenmo({
        from: headersOf(payload, "from"),
        results: headersOf(payload, "authentication-results"),
      });
      return {
        id,
        receivedAt: Number(body.internalDate),
        signed,
        subject: headersOf(payload, "subject")[0] ?? "",
        html: signed ? htmlOf(payload) : "",
      };
    },

    /** Ends the key at Google too. */
    async revoke(signal: AbortSignal, refreshToken: string): Promise<boolean> {
      const { status } = await post(signal, REVOKE, { token: refreshToken });
      return status === 200;
    },
  };
}

export type Gmail = ReturnType<typeof gmail>;

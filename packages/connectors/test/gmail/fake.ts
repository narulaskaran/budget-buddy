// A Google that answers from memory: its sign-in, and a mailbox of made-up
// emails in the markup Venmo sends. Nothing here reaches the network.
import { createHash } from "node:crypto";
import { GMAIL_SCOPE } from "../../src/gmail.ts";

export const payment = ({
  preview = "",
  title,
  dollars = "7",
  cents = "00",
  note = "Pizza",
  fields = {},
}: {
  preview?: string;
  title: string;
  dollars?: string;
  cents?: string;
  note?: string;
  fields?: Record<string, string>;
}) => `<!DOCTYPE html><html><head><title>${preview}</title><style>.title{}</style></head><body>
<span class="preheader" style="display:none">${preview}</span>
<p class="profile-image" style="margin:0"><img src="https://example.com/a" alt="image"></p>
<p class="text-center secondary-text title" style="margin:0">${title}</p>
<div class="amount-container" style="display:flex"><div class="amount-container__centered"><div class="amount-container__text-high">$</div><div class="amount-container__amount-text">${dollars}</div><span style="display:none">.</span><div class="amount-container__text-high">${cents}</div></div></div>
<p class="transaction-note secondary-text" style="margin:0">${note}</p>
<p class="text-center"><a class="venmo-button-v2" href="https://example.com">See transaction</a></p>
<div class="transaction-detail"><h2 class="transaction-detail__title">Transaction details</h2>
${Object.entries(fields)
  .map(([name, value]) =>
    name === "Payment Method"
      ? `<h3 style="margin:0">${name}</h3><div class="transaction-value">  ${value}  </div>`
      : `<h3 style="margin:0">${name}</h3><p class="transaction-value"> ${value} </p>`,
  )
  .join("")}
</div></body></html>`;

export const SIGNED =
  "mx.google.com; dkim=pass header.i=@venmo.com header.s=example header.b=abc; spf=pass (google.com: domain of bounce@email.venmo.com designates 192.0.2.1 as permitted sender) smtp.mailfrom=bounce@email.venmo.com; dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=venmo.com";

export interface FakeEmail {
  id: string;
  at: string;
  subject: string;
  html: string;
  from?: string;
  /** Authentication-Results, top first. */
  results?: string[];
}

export const paid = (
  id: string,
  at: string,
  person: string,
  dollars: number,
  note: string,
  from: "bank" | "balance" = "bank",
): FakeEmail => ({
  id,
  at,
  subject: `You paid ${person} $${dollars}.00`,
  html: payment({
    title: `You paid ${person}`,
    dollars: String(dollars),
    note,
    fields: {
      Status: "Completed",
      "Transaction ID": `4${id}`,
      "Payment Method":
        from === "bank"
          ? "EXAMPLE BANK account ending in 0000"
          : "Venmo balance",
    },
  }),
});

export const received = (
  id: string,
  at: string,
  person: string,
  dollars: number,
  note: string,
): FakeEmail => ({
  id,
  at,
  subject: `${person} paid you $${dollars}.00`,
  html: payment({
    title: `${person} paid you`,
    dollars: String(dollars),
    note,
    fields: { Status: "Completed", "Transaction ID": `4${id}` },
  }),
});

export const cashOut = (
  id: string,
  at: string,
  dollars: number,
): FakeEmail => ({
  id,
  at,
  subject: "Your Venmo Standard transfer has been initiated",
  html: `<html><body><p>Transfer Amount</p><p>$${dollars}.00</p><p>Transfer transaction ID</p><p>7${id}</p></body></html>`,
});

export function fakeGoogle(emails: FakeEmail[] = []) {
  const client = { clientId: "client-example", clientSecret: "secret-example" };
  const calls: string[] = [];
  const codes = new Map<string, string>();
  const refresh = new Map<string, boolean>();
  const access = new Set<string>();
  let issued = 0;
  const state = {
    down: false,
    /** How many of the next requests to the mailbox are turned away. */
    busy: 0,
    apiOff: false,
    scope: GMAIL_SCOPE,
    address: "sam@example.com",
  };

  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status });

  function tokens(form: URLSearchParams) {
    if (
      form.get("client_id") !== client.clientId ||
      form.get("client_secret") !== client.clientSecret
    )
      return reply(401, { error: "invalid_client" });
    let lasting: string | undefined;
    if (form.get("grant_type") === "refresh_token") {
      if (!refresh.get(form.get("refresh_token")!))
        return reply(400, { error: "invalid_grant" });
    } else {
      const verifier = createHash("sha256")
        .update(form.get("code_verifier")!)
        .digest("base64url");
      if (codes.get(form.get("code")!) !== verifier)
        return reply(400, { error: "invalid_grant" });
      // A code works once.
      codes.set(form.get("code")!, "used");
      lasting = `refresh-example-${++issued}`;
      refresh.set(lasting, true);
    }
    const token = `access-example-${++issued}`;
    access.add(token);
    return reply(200, {
      access_token: token,
      scope: state.scope,
      ...(lasting && { refresh_token: lasting }),
    });
  }

  function mailbox(url: URL) {
    const path = url.pathname.replace("/gmail/v1/users/me/", "");
    if (path === "profile") return reply(200, { emailAddress: state.address });
    if (path === "messages") {
      const q = /^from:venmo@venmo\.com after:(\d+)$/.exec(
        url.searchParams.get("q")!,
      );
      if (!q) throw Error("Searched for something else");
      const found = emails.filter(
        (m) => Date.parse(m.at) / 1000 > Number(q[1]),
      );
      const start = Number(url.searchParams.get("pageToken") ?? 0);
      // Two to a page, so that every test pages.
      return reply(200, {
        messages: found.slice(start, start + 2).map(({ id }) => ({ id })),
        ...(found.length > start + 2 && { nextPageToken: String(start + 2) }),
      });
    }
    const mail = emails.find((m) => path === `messages/${m.id}`);
    if (!mail) return reply(404, {});
    return reply(200, {
      id: mail.id,
      internalDate: String(Date.parse(mail.at)),
      payload: {
        mimeType: "multipart/alternative",
        headers: [
          ...(mail.results ?? [SIGNED]).map((value) => ({
            name: "Authentication-Results",
            value,
          })),
          { name: "From", value: mail.from ?? "Venmo <venmo@venmo.com>" },
          { name: "Subject", value: mail.subject },
        ],
        parts: [
          { mimeType: "text/plain", body: { data: "" } },
          {
            mimeType: "text/html",
            body: { data: Buffer.from(mail.html).toString("base64url") },
          },
        ],
      },
    });
  }

  function answer(url: URL, init: RequestInit): Response {
    if (state.down) return reply(503, {});
    if (url.host === "oauth2.googleapis.com") {
      const form = new URLSearchParams(String(init.body));
      if (url.pathname === "/token") return tokens(form);
      const token = form.get("token")!;
      const known = refresh.has(token);
      refresh.set(token, false);
      return reply(known ? 200 : 400, {});
    }
    if (url.host !== "gmail.googleapis.com")
      throw Error("Unexpected request to " + url.host);
    const bearer = new Headers(init.headers).get("authorization") ?? "";
    if (!access.has(bearer.replace("Bearer ", ""))) return reply(401, {});
    if (state.busy > 0) {
      state.busy--;
      return reply(429, { error: { status: "RESOURCE_EXHAUSTED" } });
    }
    if (state.apiOff)
      return reply(403, {
        error: { errors: [{ reason: "accessNotConfigured" }] },
      });
    return mailbox(url);
  }

  return {
    client,
    emails,
    state,
    /** Every request made, as "GET host/path". */
    calls,
    /** Ends every key, as the user can in their Google account. */
    signOut() {
      for (const token of refresh.keys()) refresh.set(token, false);
    },
    working: () => [...refresh.values()].filter(Boolean).length,
    fetch: (async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = new URL(String(input));
      calls.push(`${init.method ?? "GET"} ${url.host}${url.pathname}`);
      return answer(url, init);
    }) as typeof fetch,
    /** The user agrees: the address their browser ends on. */
    agree(question: string) {
      const asked = new URL(question).searchParams;
      const code = `code-example-${++issued}`;
      codes.set(code, asked.get("code_challenge")!);
      return `http://localhost/?state=${asked.get("state")}&code=${code}&scope=${GMAIL_SCOPE}`;
    },
  };
}
export type FakeGoogle = ReturnType<typeof fakeGoogle>;

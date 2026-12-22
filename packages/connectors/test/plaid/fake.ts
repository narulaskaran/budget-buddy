// A Plaid that answers from a file of responses, with just enough state to
// refuse wrong tokens, page, and forget a removed Item.
import { readFileSync } from "node:fs";

type Json = Record<string, any>;
export interface Reply {
  status: number;
  body: Json | string;
  headers?: Record<string, string>;
}

export interface Fixture {
  source: string;
  today: string;
  endpoints: Json;
}

export const readFixture = (name = "documented"): Fixture =>
  JSON.parse(
    readFileSync(new URL(`./${name}.json`, import.meta.url), "utf8"),
  ) as Fixture;

export const failure = (
  code: string,
  type = "ITEM_ERROR",
  status = 400,
  extra: Json = {},
): Reply => ({
  status,
  body: {
    error_type: type,
    error_code: code,
    error_message: "the request failed",
    display_message: null,
    request_id: "request-example",
    ...extra,
  },
});

const invalid = (code: string) => failure(code, "INVALID_INPUT");

export function fakePlaid(fixture: Fixture = readFixture()) {
  const publicTokens = new Set<string>();
  const access = new Map<string, string>();
  const requests: { path: string; url: string; body: Json }[] = [];
  const overrides = new Map<string, (body: Json) => Reply | null>();
  let issued = 0;

  function answer(path: string, body: Json): Reply {
    const override = overrides.get(path)?.(body);
    if (override) return override;
    const saved = fixture.endpoints[path] as Json;
    const ok = (data: Json): Reply => ({ status: 200, body: data });
    if (path === "/link/token/create") {
      if (body.access_token && !access.has(body.access_token))
        return invalid("INVALID_ACCESS_TOKEN");
      return ok({
        ...saved,
        link_token: `link-sandbox-fake-${++issued}`,
      });
    }
    if (path === "/item/public_token/exchange") {
      if (!publicTokens.delete(body.public_token))
        return invalid("INVALID_PUBLIC_TOKEN");
      const n = ++issued;
      const token = `access-sandbox-fake-${n}`;
      access.set(token, `item-fake-${n}`);
      return ok({ ...saved, access_token: token, item_id: `item-fake-${n}` });
    }
    const itemId = access.get(body.access_token);
    if (!itemId) return invalid("INVALID_ACCESS_TOKEN");
    if (path === "/item/remove") {
      access.delete(body.access_token);
      return ok(saved);
    }
    if (path === "/item/get")
      return ok({ ...saved, item: { ...saved.item, item_id: itemId } });
    if (path === "/transactions/sync") {
      const pages = saved as unknown as Json[];
      if (!body.cursor) return ok(pages[0]!);
      const at = pages.findIndex((page) => page.next_cursor === body.cursor);
      if (at < 0) return invalid("INVALID_FIELD");
      return ok(
        pages[at + 1] ?? {
          ...pages[at],
          added: [],
          modified: [],
          removed: [],
          has_more: false,
        },
      );
    }
    if (path === "/investments/transactions/get") {
      const rows = (saved.investment_transactions as Json[]).filter(
        (row) => row.date >= body.start_date && row.date <= body.end_date,
      );
      const { offset, count } = body.options;
      return ok({
        ...saved,
        investment_transactions: rows.slice(offset, offset + count),
        total_investment_transactions: rows.length,
      });
    }
    return saved ? ok(saved) : invalid("UNKNOWN_PATH");
  }

  const send = (async (input: unknown, init?: RequestInit) => {
    init?.signal?.throwIfAborted();
    const url = String(input);
    const path = new URL(url).pathname;
    const body = JSON.parse(String(init?.body)) as Json;
    requests.push({ path, url, body });
    const reply = answer(path, body);
    return new Response(
      typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body),
      { status: reply.status, headers: reply.headers },
    );
  }) as typeof fetch;

  return {
    fetch: send,
    answer,
    requests,
    access,
    /** What Link's success event would hand the browser. */
    publicToken() {
      const token = `public-sandbox-fake-${++issued}`;
      publicTokens.add(token);
      return token;
    },
    /** Answers this path another way; return null to answer as usual. */
    on(path: string, reply: ((body: Json) => Reply | null) | null) {
      if (reply) overrides.set(path, reply);
      else overrides.delete(path);
    },
    calls: (path: string) => requests.filter((r) => r.path === path),
  };
}

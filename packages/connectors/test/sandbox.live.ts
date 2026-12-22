// The contract over Plaid's Sandbox. Run it with `pnpm plaid:sandbox`. What it
// is sent back is cleaned and saved as `plaid/sandbox.json`, which the ordinary
// tests then replay.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterAll, expect, it } from "vitest";
import { connectorContract } from "../contract.ts";
import { plaidBank, type Connector } from "../src/index.ts";
import { call, scrub } from "../src/plaid/call.ts";
import { signal } from "./helpers.ts";

const { PLAID_ENV, PLAID_CLIENT_ID, PLAID_SECRET } = process.env;
if (PLAID_ENV !== "sandbox" || !PLAID_CLIENT_ID || !PLAID_SECRET)
  throw new Error("Sandbox keys only: see `pnpm plaid:sandbox`");

const today = new Date().toISOString().slice(0, 10);
const RECORDED = new Set([
  "/link/token/create",
  "/item/public_token/exchange",
  "/transactions/sync",
  "/accounts/get",
  "/investments/holdings/get",
  "/investments/transactions/get",
  "/item/get",
  "/item/remove",
]);
const HIDDEN = new Set([
  "access_token",
  "public_token",
  "link_token",
  "item_id",
  "request_id",
]);
const endpoints: Record<string, any> = {};

const complete = (page: any) =>
  page?.has_more === false &&
  page.transactions_update_status === "HISTORICAL_UPDATE_COMPLETE";

const guarded: typeof fetch = async (input, init) => {
  if (new URL(String(input)).origin !== "https://sandbox.plaid.com")
    throw new Error("Refusing to call anything but Sandbox");
  return fetch(input, init);
};

/** Used for one login only: every login has its own account IDs. */
const recorder: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  const response = await guarded(input, init);
  if (!response.ok || !RECORDED.has(url.pathname)) return response;
  const data = (await response.clone().json()) as any;
  if (url.pathname !== "/transactions/sync") endpoints[url.pathname] = data;
  else {
    const saved = endpoints[url.pathname] ?? [];
    // One whole run of pages is what the replay needs.
    if (complete(saved.at(-1))) return response;
    const first = !JSON.parse(String(init?.body)).cursor;
    endpoints[url.pathname] = [...(first ? [] : saved), data];
  }
  return response;
};

const options = {
  environment: "sandbox" as const,
  clientId: PLAID_CLIENT_ID,
  secret: PLAID_SECRET,
  fetch: guarded,
};
const post = (path: string, body: Record<string, unknown>) =>
  call(options, console.log, path, body, signal);

async function publicToken(): Promise<string> {
  const data = await post("/sandbox/public_token/create", {
    institution_id: "ins_109508",
    initial_products: ["transactions", "investments"],
    options: { transactions: { days_requested: 730 } },
  });
  return data.public_token as string;
}

async function until<T>(read: () => Promise<T>, done: (value: T) => boolean) {
  for (let n = 0; ; n++) {
    const value = await read();
    if (done(value) || n === 40) return value;
    await sleep(3000);
  }
}

/** Waits for history before the first page, as the app does by polling. */
function patient(connector: Connector): Connector {
  return {
    ...connector,
    syncPage: (token, cursor, stop) =>
      cursor || stop.aborted
        ? connector.syncPage(token, cursor, stop)
        : until(
            () => connector.syncPage(token, cursor, stop),
            (page) => page.history === "historicalComplete",
          ),
  };
}

const connector = (extra = {}) =>
  plaidBank({ ...options, ...extra, today: () => today });

async function linked(extra = {}) {
  const bank = patient(connector(extra));
  const { accessToken } = await bank.exchange(await publicToken(), signal);
  return { bank, token: accessToken };
}

connectorContract(async () => ({
  connector: patient(connector()),
  publicToken: await publicToken(),
  today,
}));

it("has two years of history, holdings and investment transactions", async () => {
  const { bank, token } = await linked({ fetch: recorder });
  await bank.startLink("bank", signal);
  await bank.accounts(token, signal);
  await bank.status(token, signal);
  const added = [];
  for (let cursor: string | null = null, more = true; more;) {
    const page = await bank.syncPage(token, cursor, signal);
    added.push(...page.added);
    ({ nextCursor: cursor, hasMore: more } = page);
  }
  const holdings = await until(
    () => bank.holdings(token, signal),
    (p) => p.holdings.length > 0,
  );
  const history = await until(
    () => bank.investmentHistory(token, today, signal),
    (h) => h.transactions.length > 0,
  );
  await bank.remove(token, signal);
  console.log("oldest transaction:", added.map((r) => r.date).sort()[0]);
  console.log("holdings:", holdings.holdings.length);
  console.log("investment transactions:", history.transactions.length);
  expect(holdings.holdings.length).toBeGreaterThan(0);
  expect(history.transactions.length).toBeGreaterThan(0);
});

// Plaid says to leave product settings out of update mode; SPEC 3.2 asks for
// 730 days on every link token. The app sends them.
it("accepts a repair link token with 730 days", async () => {
  const { token } = await linked();
  const base = {
    client_name: "Budget Buddy",
    language: "en",
    country_codes: ["US"],
    user: { client_user_id: "budget-buddy" },
    access_token: token.reveal(),
    update: { account_selection_enabled: true },
  };
  const outcome = (extra: object) =>
    post("/link/token/create", { ...base, ...extra }).then(
      () => "accepted",
      (error: { providerCode?: string }) => String(error.providerCode),
    );
  const without = await outcome({});
  const sent = await outcome({ transactions: { days_requested: 730 } });
  console.log("repair without days_requested:", without);
  console.log("repair with days_requested:", sent);
  expect(sent).toBe("accepted");
});

it("reports a login that needs repair", async () => {
  const { bank, token } = await linked();
  await post("/sandbox/item/reset_login", { access_token: token.reveal() });
  const status = await bank.status(token, signal);
  await expect(bank.accounts(token, signal)).rejects.toMatchObject({
    kind: "loginNeeded",
  });
  expect(status.error?.kind).toBe("loginNeeded");
});

afterAll(() => {
  const clean = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(clean);
    if (typeof value === "string")
      return scrub(value, [PLAID_CLIENT_ID, PLAID_SECRET]);
    if (value === null || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [
        key,
        HIDDEN.has(key) ? "removed" : clean(inner),
      ]),
    );
  };
  // A partial run would leave a file the ordinary tests cannot replay.
  if (
    ![...RECORDED].every((path) => path in endpoints) ||
    !complete(endpoints["/transactions/sync"].at(-1))
  ) {
    console.log("Not every endpoint answered; nothing recorded.");
    return;
  }
  const text = JSON.stringify(
    {
      source: "Recorded from Plaid Sandbox by `pnpm plaid:sandbox`, cleaned.",
      today,
      endpoints: clean(endpoints),
    },
    null,
    2,
  );
  if (text.includes(PLAID_SECRET) || text.includes(PLAID_CLIENT_ID))
    throw new Error("A key is in the recording; not saved");
  const file = join(import.meta.dirname, "plaid", "sandbox.json");
  writeFileSync(file, text + "\n");
  console.log("Recorded", file);
});

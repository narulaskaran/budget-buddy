import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { connectorContract } from "../contract.ts";
import {
  AccessToken,
  BankError,
  plaidBank,
  type PlaidBankOptions,
} from "../src/index.ts";
import { accountKind, combineLots } from "../src/plaid/bank.ts";
import { send } from "../src/plaid/host.ts";
import { fakePlaid, failure, readFixture, type Reply } from "./plaid/fake.ts";
import { signal } from "./helpers.ts";

const SECRET = "plaid-secret-value";

function setup(extra: Partial<PlaidBankOptions> = {}, name = "documented") {
  const fixture = readFixture(name);
  const fake = fakePlaid(fixture);
  const logs: string[] = [];
  const connector = plaidBank({
    environment: "sandbox",
    clientId: "client-id-value",
    secret: SECRET,
    fetch: fake.fetch,
    today: () => fixture.today,
    log: (line) => logs.push(line),
    ...extra,
  });
  return { fake, connector, logs, today: fixture.today };
}

async function linked(extra: Partial<PlaidBankOptions> = {}) {
  const all = setup(extra);
  const { accessToken } = await all.connector.exchange(
    all.fake.publicToken(),
    signal,
  );
  return { ...all, token: accessToken };
}

// "sandbox.json" is what `pnpm plaid:sandbox` records, once someone has run it.
for (const name of ["documented", "sandbox"]) {
  if (!existsSync(join(import.meta.dirname, "plaid", name + ".json"))) continue;
  describe(`Plaid over ${name} responses`, () => {
    connectorContract(async () => {
      const { connector, fake, today } = setup({}, name);
      return { connector, publicToken: fake.publicToken(), today };
    });
  });
}

it("keeps tokens out of the response files", () => {
  const dir = join(import.meta.dirname, "plaid");
  const files = readdirSync(dir).filter((file) => file.endsWith(".json"));
  expect(files).toContain("documented.json");
  for (const file of files)
    expect(readFileSync(join(dir, file), "utf8")).not.toMatch(
      /(access|public|link)-(sandbox|production|development)-/,
    );
});

it("runs the live tests against Sandbox only", () => {
  const script = resolve(
    import.meta.dirname,
    "../../../tools/plaid-sandbox.ts",
  );
  const keys = { PLAID_CLIENT_ID: "a", PLAID_SECRET: "b" };
  for (const env of [
    keys,
    { ...keys, PLAID_ENV: "production" },
    { PLAID_ENV: "sandbox" },
  ]) {
    const run = spawnSync(process.execPath, [script], { env, timeout: 30_000 });
    expect(run.status).toBe(1);
    expect(String(run.stderr)).toMatch(/Sandbox/);
  }
});

describe("what is asked of Plaid", () => {
  it("asks 730 days on every link token and on a first sync", async () => {
    const { connector, fake, token } = await linked();
    await connector.startLink("bank", signal);
    await connector.startLink("investment", signal);
    await connector.startRepair(token, signal);
    const bodies = fake.calls("/link/token/create").map((r) => r.body);
    expect(bodies.map((b) => b.transactions.days_requested)).toEqual([
      730, 730, 730,
    ]);
    expect(bodies.map((b) => b.products)).toEqual([
      ["transactions"],
      ["investments"],
      undefined,
    ]);
    expect(bodies[2]).toMatchObject({
      access_token: token.reveal(),
      update: { account_selection_enabled: true },
    });

    const page = await connector.syncPage(token, null, signal);
    await connector.syncPage(token, "", signal);
    await connector.syncPage(token, page.nextCursor, signal);
    const sent = fake.calls("/transactions/sync").map((r) => r.body);
    expect(sent.map((b) => b.options.days_requested)).toEqual([
      730,
      730,
      undefined,
    ]);
    expect(sent.map((b) => "cursor" in b)).toEqual([false, false, true]);
  });

  it("sends the keys as headers and follows no redirect", async () => {
    let init: RequestInit | undefined;
    const { connector } = setup({
      fetch: async (_, given) => {
        init = given;
        return new Response("{}");
      },
    });
    await expect(connector.startLink("bank", signal)).rejects.toMatchObject({
      kind: "temporarilyDown",
    });
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).get("PLAID-SECRET")).toBe(SECRET);
    expect(String(init?.body)).not.toContain(SECRET);
  });
});

describe("the way to production", () => {
  const open = { confirmed: () => true, keyMatches: () => true };
  const good = { transactions: { days_requested: 730 } };
  const options = (lock = open, calls: string[] = []) => ({
    environment: "production" as const,
    clientId: "c",
    secret: "s",
    lock,
    fetch: (async (url: string) => {
      calls.push(url);
      return new Response("{}");
    }) as typeof fetch,
  });

  it("opens only with the lock, the key and 730 days", async () => {
    const calls: string[] = [];
    await send(options(open, calls), "/link/token/create", good, signal);
    expect(calls).toEqual(["https://production.plaid.com/link/token/create"]);
    const bad: [Parameters<typeof send>[0], string, object][] = [
      [{ ...options(), lock: undefined }, "/link/token/create", good],
      [
        options({ ...open, confirmed: () => false }),
        "/link/token/create",
        good,
      ],
      [options({ ...open, keyMatches: () => false }), "/accounts/get", {}],
      [options(), "/link/token/create", {}],
      [
        options(),
        "/link/token/create",
        { transactions: { days_requested: 90 } },
      ],
      [
        options(),
        "/link/token/create",
        { transactions: { days_requested: "730" } },
      ],
      // A body that would serialise without it.
      [
        options(),
        "/link/token/create",
        { transactions: { days_requested: 730 }, toJSON: () => ({}) },
      ],
      [options(), "/link/token/create/", good],
      [options(), "/link/token/create?x", {}],
      [options(), "/sandbox/public_token/create", good],
    ];
    for (const [given, path, body] of bad) {
      const reached: string[] = [];
      given.fetch = (async (url: string) => {
        reached.push(url);
        return new Response("{}");
      }) as typeof fetch;
      await expect(send(given, path, body, signal)).rejects.toMatchObject({
        kind: "refused",
        noEffect: true,
      });
      expect(reached).toEqual([]);
    }
  });

  it("is called from one place in the whole source", () => {
    const root = resolve(import.meta.dirname, "../../..");
    const found: string[] = [];
    for (const top of ["apps", "packages", "tools"])
      for (const file of readdirSync(join(root, top), {
        recursive: true,
        encoding: "utf8",
      })) {
        if (!/\.(ts|tsx|mjs|js|sh)$/.test(file)) continue;
        if (/node_modules|dist|\.test\.ts$/.test(file)) continue;
        const text = readFileSync(join(root, top, file), "utf8");
        const times = text.split("production.plaid.com").length - 1;
        for (let n = 0; n < times; n++) found.push(`${top}/${file}`);
      }
    expect(found).toEqual([
      // A header only: it lets Plaid's own window in the browser reach Plaid.
      "apps/server/src/access.ts",
      "packages/connectors/src/plaid/host.ts",
    ]);
  });
});

describe("failures", () => {
  const item = (code: string, extra = {}) =>
    failure(code, "ITEM_ERROR", 400, extra);
  it.each<[string, Reply, string]>([
    ["login", item("ITEM_LOGIN_REQUIRED"), "loginNeeded"],
    [
      "expired consent",
      item("ITEM_LOGIN_REQUIRED", {
        error_code_reason: "OAUTH_CONSENT_EXPIRED",
      }),
      "consentExpired",
    ],
    ["revoked", item("USER_PERMISSION_REVOKED"), "consentExpired"],
    ["locked", item("ITEM_LOCKED"), "loginNeeded"],
    ["not ready", item("PRODUCT_NOT_READY"), "historyNotReady"],
    [
      "changed",
      failure(
        "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION",
        "TRANSACTIONS_ERROR",
      ),
      "changedDuringPagination",
    ],
    [
      "rate",
      failure("ACCOUNTS_LIMIT", "RATE_LIMIT_EXCEEDED", 429),
      "rateLimited",
    ],
    [
      "bank down",
      failure("INSTITUTION_DOWN", "INSTITUTION_ERROR"),
      "temporarilyDown",
    ],
    [
      "bank gone",
      failure("INSTITUTION_NO_LONGER_SUPPORTED", "INSTITUTION_ERROR"),
      "refused",
    ],
    [
      "Plaid down",
      failure("INTERNAL_SERVER_ERROR", "API_ERROR", 500),
      "temporarilyDown",
    ],
    ["a gateway page", { status: 502, body: "<html>" }, "temporarilyDown"],
    ["bad keys", failure("INVALID_API_KEYS", "INVALID_INPUT"), "refused"],
  ])("turns %s into one of the kinds", async (_, reply, kind) => {
    const { connector, fake, token } = await linked();
    fake.on("/accounts/get", () => reply);
    await expect(connector.accounts(token, signal)).rejects.toMatchObject({
      name: "BankError",
      kind,
    });
  });

  it("says whether anything may have happened", async () => {
    const { connector, fake } = setup();
    const at = async (reply: Reply) => {
      fake.on("/item/public_token/exchange", () => reply);
      return (await connector
        .exchange("public-sandbox-x", signal)
        .catch((e: unknown) => e)) as BankError;
    };
    expect((await at(failure("INVALID_PUBLIC_TOKEN"))).noEffect).toBe(true);
    expect((await at({ status: 400, body: "<html>" })).noEffect).toBe(false);
    expect((await at({ status: 200, body: "{}" })).noEffect).toBe(false);
    expect(
      (await at(failure("INTERNAL_SERVER_ERROR", "API_ERROR", 500))).noEffect,
    ).toBe(false);
    for (const [code, unsent] of [
      ["ECONNREFUSED", true],
      ["ENOTFOUND", true],
      ["ECONNRESET", false],
    ] as const) {
      const broken = setup({
        fetch: async () => {
          throw new TypeError("fetch failed", { cause: { code } });
        },
      }).connector;
      await expect(
        broken.exchange("public-sandbox-x", signal),
      ).rejects.toMatchObject({ kind: "temporarilyDown", noEffect: unsent });
    }
  });

  it("waits as long as Plaid says", async () => {
    const { connector, fake, token } = await linked();
    fake.on("/accounts/get", () => ({
      ...failure("ACCOUNTS_LIMIT", "RATE_LIMIT_EXCEEDED", 429),
      headers: { "retry-after": "7" },
    }));
    await expect(connector.accounts(token, signal)).rejects.toMatchObject({
      retryAfterMs: 7000,
    });
  });

  it("logs Plaid's words and request ID, never a secret", async () => {
    const { connector, fake, token, logs } = await linked();
    const echo = `${token.reveal()} ${SECRET} client-id-value`;
    fake.on("/accounts/get", () =>
      failure(echo, "ITEM_ERROR", 400, { error_message: "no " + echo }),
    );
    const error = (await connector
      .accounts(token, signal)
      .catch((e: unknown) => e)) as BankError;
    const said = [
      ...logs,
      error.message,
      error.providerCode,
      error.stack,
      JSON.stringify(error),
    ].join("\n");
    expect(logs.join()).toContain("request-example");
    expect(logs.join()).toContain("no [redacted]");
    for (const secret of [token.reveal(), SECRET, "client-id-value"])
      expect(said).not.toContain(secret);
  });

  it("gives nothing, not an error, where there are no investments", async () => {
    const { connector, fake, token, today } = await linked();
    for (const code of ["NO_INVESTMENT_ACCOUNTS", "PRODUCT_NOT_READY"]) {
      fake.on("/investments/holdings/get", () => failure(code));
      fake.on("/investments/transactions/get", () => failure(code));
      expect(await connector.holdings(token, signal)).toEqual({
        holdings: [],
        securities: [],
      });
      expect(await connector.investmentHistory(token, today, signal)).toEqual({
        transactions: [],
        securities: [],
      });
    }
    fake.on("/transactions/sync", () => failure("PRODUCTS_NOT_SUPPORTED"));
    expect(await connector.syncPage(token, null, signal)).toMatchObject({
      added: [],
      nextCursor: "",
      history: "historicalComplete",
    });
    fake.on("/investments/holdings/get", () => failure("ITEM_LOGIN_REQUIRED"));
    await expect(connector.holdings(token, signal)).rejects.toMatchObject({
      kind: "loginNeeded",
    });
  });

  it("refuses a token that was removed", async () => {
    const { connector } = await linked();
    await expect(
      connector.remove(new AccessToken("other"), signal),
    ).rejects.toMatchObject({ providerCode: "INVALID_ACCESS_TOKEN" });
  });
});

it("adds up several lots of one security", () => {
  const lot = {
    account_id: "a",
    security_id: "s",
    quantity: 0.1,
    institution_price: 10,
    institution_price_as_of: "2026-03-09",
    institution_value: 1.005,
    cost_basis: 0.1,
    iso_currency_code: "USD",
  };
  const [sum, other] = combineLots([
    lot,
    { ...lot, quantity: 0.2, institution_value: 2, cost_basis: 0.2 },
    { ...lot, security_id: "t" },
  ]);
  expect(sum).toMatchObject({
    quantity: "0.3",
    valueCents: 301,
    costBasisCents: 30,
    priceCents: 1000,
  });
  expect(sum?.raw).toMatchObject({ lots: [{}, {}] });
  expect(other?.providerSecurityId).toBe("t");
  const unknown = combineLots([
    { ...lot, quantity: -5 },
    { ...lot, quantity: 2.25, cost_basis: null },
  ])[0];
  expect(unknown).toMatchObject({ quantity: "-2.75", costBasisCents: null });
});

it("names each kind of account", () => {
  expect(
    [
      ["depository", "checking"],
      ["depository", "money market"],
      ["depository", "cash management"],
      ["credit", "credit card"],
      ["loan", "mortgage"],
      ["investment", "401k"],
      ["other", null],
    ].map(([type, sub]) => accountKind(type!, sub!)),
  ).toEqual([
    "checking",
    "savings",
    "cash",
    "credit",
    "loan",
    "investment",
    "other",
  ]);
});

it("collects every offset of investment history", async () => {
  const { connector, fake, token, today } = await linked();
  const row =
    readFixture().endpoints["/investments/transactions/get"]
      .investment_transactions[0];
  const rows = Array.from({ length: 1201 }, (_, i) => ({
    ...row,
    investment_transaction_id: "t" + i,
  }));
  fake.on("/investments/transactions/get", (body) => ({
    status: 200,
    body: {
      securities: [],
      investment_transactions: rows.slice(
        body.options.offset,
        body.options.offset + body.options.count,
      ),
      total_investment_transactions: rows.length,
    },
  }));
  const history = await connector.investmentHistory(token, today, signal);
  expect(history.transactions).toHaveLength(1201);
  expect(
    fake.calls("/investments/transactions/get").map((r) => r.body.start_date),
  ).toEqual(["2024-03-10", "2024-03-10", "2024-03-10"]);
});

it("reads the status, the balance date and the raw descriptions", async () => {
  const { connector, fake, token, today } = await linked();
  expect(await connector.status(token, signal)).toMatchObject({
    institutionId: "ins_109508",
    institutionName: "First Platypus Bank",
    consentExpiresAt: "2027-03-16T15:53:00Z",
    lastUpdatedAt: "2019-02-15T15:52:39Z",
  });
  const saved = readFixture().endpoints["/accounts/get"];
  const [first] = saved.accounts;
  fake.on("/accounts/get", () => ({
    status: 200,
    body: {
      accounts: [
        first,
        {
          ...first,
          account_id: "dated",
          balances: {
            ...first.balances,
            last_updated_datetime: "2026-03-01T23:59:00Z",
          },
        },
      ],
    },
  }));
  expect((await connector.accounts(token, signal)).map((a) => a.asOf)).toEqual([
    today,
    "2026-03-01",
  ]);
  await connector.syncPage(token, null, signal);
  expect(
    fake.calls("/transactions/sync")[0]?.body.options
      .include_original_description,
  ).toBe(true);
  fake.on("/transactions/sync", () => failure("NO_ACCOUNTS"));
  expect((await connector.syncPage(token, "c", signal)).hasMore).toBe(false);
});

it("fails a reply that lacks what was asked for", async () => {
  const { connector, fake, token, today } = await linked();
  const down = { name: "BankError", kind: "temporarilyDown" };
  const reply = (body: object) => () => ({ status: 200, body });
  fake.on("/accounts/get", reply({}));
  fake.on("/item/get", reply({}));
  fake.on("/transactions/sync", reply({ added: [] }));
  await expect(connector.accounts(token, signal)).rejects.toMatchObject(down);
  await expect(connector.status(token, signal)).rejects.toMatchObject(down);
  await expect(connector.syncPage(token, null, signal)).rejects.toMatchObject(
    down,
  );
  for (const body of [
    { securities: [], investment_transactions: [] },
    {
      securities: [],
      investment_transactions: [],
      total_investment_transactions: 1,
    },
  ]) {
    fake.on("/investments/transactions/get", reply(body));
    await expect(
      connector.investmentHistory(token, today, signal),
    ).rejects.toMatchObject(down);
  }
});

it("reads rate limits, gateway errors and aborts for what they are", async () => {
  const { connector, fake, token } = await linked();
  const get = (reply: Reply) => {
    fake.on("/accounts/get", () => reply);
    return connector.accounts(token, signal);
  };
  await expect(
    get({ status: 429, body: "", headers: { "retry-after": "1" } }),
  ).rejects.toMatchObject({ kind: "rateLimited", retryAfterMs: 1000 });
  await expect(get({ status: 500, body: "" })).rejects.toMatchObject({
    kind: "temporarilyDown",
  });
  const stop = new AbortController();
  const hung = plaidBank({
    environment: "sandbox",
    clientId: "c",
    secret: "s",
    today: () => "2026-03-10",
    fetch: async () => {
      stop.abort();
      throw stop.signal.reason;
    },
  });
  await expect(hung.accounts(token, stop.signal)).rejects.toMatchObject({
    name: "AbortError",
  });
});

it("signs debts and keeps each account's currency", async () => {
  const { connector, token } = await linked();
  const accounts = await connector.accounts(token, signal);
  const of = (id: string) => accounts.find((a) => a.providerAccountId === id);
  expect(of("example-card")).toMatchObject({
    kind: "credit",
    balanceCents: -41025,
    availableCents: 158975,
    creditLimitCents: 200000,
    currency: "USD",
  });
  expect(of("example-loan")).toMatchObject({
    kind: "loan",
    balanceCents: -5630206,
  });
  expect(of("example-cad")).toMatchObject({
    kind: "savings",
    balanceCents: 123456,
    currency: "CAD",
  });
});

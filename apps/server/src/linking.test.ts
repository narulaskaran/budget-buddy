import { readFileSync, existsSync } from "node:fs";
import { inspect } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { plaidBank } from "@budget-buddy/connectors";
import { checkCode, credentials } from "@budget-buddy/db/secrets";
import {
  failure,
  type Reply,
} from "../../../packages/connectors/test/plaid/fake.ts";
import { CLIENT_ID, harness, SECRET } from "./linking-harness.ts";

const open: ReturnType<typeof harness>[] = [];
function app(given: Parameters<typeof harness>[0] = {}) {
  const made = harness(given);
  open.push(made);
  return made;
}
afterEach(async () => {
  for (const made of open.splice(0)) await made.close();
});

describe("linking a bank", () => {
  it("stores the token encrypted with its slot, syncs, then backs up", async () => {
    let seen = -1;
    const a = app({
      afterLink: () => {
        seen = a.count("transactions");
      },
    });
    expect(await a.list()).toMatchObject({
      banks: [],
      used: 0,
      limit: 10,
      setup: "ready",
      session: null,
    });
    const linked = await a.link();
    expect(linked.session).toMatchObject({ used: 0, existing: [] });
    expect(linked.body).toMatchObject({ status: "linked" });
    expect(seen).toBeGreaterThan(0);
    expect(a.count("connection_slots")).toBe(1);
    expect(a.count("exchange_intents")).toBe(0);
    const token = credentials(a.db, a.key).accessToken(
      linked.body.connectionId,
    );
    expect(token).toMatch(/^access-sandbox-fake-/);
    const now = await a.list();
    expect(now.used).toBe(1);
    expect(now.banks).toEqual([
      expect.objectContaining({
        id: linked.body.connectionId,
        name: "First Platypus Bank",
        state: "Up to date",
        status: "upToDate",
        action: "Sync",
        environment: "production",
      }),
    ]);
    expect(now.banks[0].accounts).toContain("Plaid Checking");
    expect(now.banks[0].last).toBeTruthy();
  });

  it("shows what Link saw until the first sync has run", async () => {
    const a = app();
    a.fake.on("/transactions/sync", () =>
      failure("INSTITUTION_DOWN", "INSTITUTION_ERROR"),
    );
    await a.link();
    expect((await a.list()).banks[0]).toMatchObject({
      accounts: ["Plaid Checking"],
      last: null,
      state: "Sync problem",
    });
    expect(a.backups.count).toBe(1);
  });

  it("does not count a Sandbox Item towards the ten", async () => {
    const a = app({ environment: "sandbox", unlocked: false });
    expect((await a.link()).body.status).toBe("linked");
    expect(a.count("connection_slots")).toBe(1);
    expect((await a.list()).used).toBe(0);
  });

  it("answers a repeated completion without a second exchange", async () => {
    const a = app();
    const linked = await a.link();
    const again = await a.request(
      "POST",
      `/link/${linked.session.sessionId}/complete`,
      a.bankResult(),
    );
    expect(again.body).toEqual(linked.body);
    expect(a.exchanges()).toBe(1);
  });

  it("gives sync every saved token at start", async () => {
    const a = app();
    const { body } = await a.link();
    await a.sync.unregister(body.connectionId);
    expect((await a.sync.sync(body.connectionId))[0]?.ok).toBe(false);
    await a.service().start();
    expect((await a.sync.sync(body.connectionId))[0]?.ok).toBe(true);
  });

  it("needs Plaid to be set up", async () => {
    const a = app({ environment: null });
    expect(await a.list()).toMatchObject({ setup: "missing" });
    const response = await a.request("POST", "/link", { product: "bank" });
    expect(response.status).toBe(503);
    expect(a.count("link_sessions")).toBe(0);
  });
});

describe("the production lock", () => {
  it("opens only for the check code", async () => {
    const a = app({ unlocked: false });
    expect((await a.list()).setup).toBe("locked");
    const refused = await a.request("POST", "/link", { product: "bank" });
    expect(refused.status).toBe(403);
    expect(a.fake.requests).toEqual([]);
    const code = checkCode(a.key);
    const wrong = await a.request("POST", "/unlock", { code: "00000000x" });
    expect(wrong.status).toBe(400);
    expect((await a.list()).setup).toBe("locked");
    const right = await a.request("POST", "/unlock", {
      code: ` ${code.toUpperCase()} `,
    });
    expect(right.status).toBe(200);
    expect((await a.list()).setup).toBe("ready");
    expect(a.replies.join()).not.toContain(code);
    await a.link();
    expect(a.fake.requests[0]?.url).toContain("//production.");
  });
});

describe("the ten slots", () => {
  it("stops new links at ten, not repairs", async () => {
    const a = app();
    const { body } = await a.link();
    a.db.exec(`
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<9)
      INSERT INTO connections(environment,item_id,connection_state)
      SELECT 'production','old-'||i,'removed' FROM n;
      INSERT INTO connection_slots(connection_id,created_at)
      SELECT id,'2026-01-01' FROM connections WHERE item_id LIKE 'old-%';
    `);
    expect((await a.list()).used).toBe(10);
    const full = await a.request("POST", "/link", { product: "bank" });
    expect(full.status).toBe(409);
    expect(full.body.error.code).toBe("no_slots");
    expect(() => a.db.exec("DELETE FROM connection_slots")).toThrow();
    const repair = await a.request("POST", `/${body.connectionId}/repair`);
    expect(repair.status).toBe(200);
  });
});

describe("a likely duplicate", () => {
  it("asks before the exchange, and continues only when told", async () => {
    const a = app();
    const first = await a.link();
    const session = await a.request("POST", "/link", { product: "bank" });
    expect(session.body.existing).toEqual([
      expect.objectContaining({ id: first.body.connectionId }),
    ]);
    const result = a.bankResult();
    const path = `/link/${session.body.sessionId}/complete`;
    const asked = await a.request("POST", path, result);
    expect(asked.body).toEqual({
      status: "duplicate",
      duplicate: {
        connectionId: first.body.connectionId,
        name: "First Platypus Bank",
      },
      message: expect.stringContaining("already used a slot"),
    });
    // Stopping here leaves the slot counted, and says so.
    await a.request("DELETE", `/link/${session.body.sessionId}`);
    const stopped = await a.list();
    expect(stopped.used).toBe(2);
    expect(stopped.banks[1]).toMatchObject({
      state: "Opened but not used",
      status: "unused",
      action: null,
    });
    await a.request("POST", path, result);
    expect((await a.list()).used).toBe(2);
    expect(a.exchanges()).toBe(1);
    expect(a.count("exchange_intents")).toBe(0);
    const told = await a.request("POST", path, {
      ...result,
      confirmDuplicate: true,
    });
    await a.linking.idle();
    expect(told.body.status).toBe("linked");
    expect((await a.list()).used).toBe(2);
  });

  it.each([
    ["same mask", { accounts: [{ name: "Other", mask: "0000" }] }, true],
    [
      "same name",
      { accounts: [{ name: "plaid checking ", mask: null }] },
      true,
    ],
    ["no accounts told", { accounts: [] }, true],
    ["by name only", { institutionId: null }, true],
    ["no institution", { institutionId: null, institutionName: null }, true],
    ["other accounts", { accounts: [{ name: "New", mask: "9999" }] }, false],
    [
      "another bank",
      { institutionId: "ins_1", institutionName: "Other Bank" },
      false,
    ],
  ])("%s", async (_, change, asks) => {
    const a = app();
    await a.link();
    const second = await a.link(change);
    expect(second.body.status).toBe(asks ? "duplicate" : "linked");
  });
});

describe("one link at a time", () => {
  const start = (a: ReturnType<typeof app>) =>
    a.request("POST", "/link", { product: "investment" });

  it("frees an abandoned session when it expires or is cancelled", async () => {
    const a = app();
    const first = await start(a);
    expect((await start(a)).status).toBe(409);
    expect((await a.list()).session).toMatchObject({
      id: first.body.sessionId,
    });
    await a.request("DELETE", `/link/${first.body.sessionId}`);
    const second = await start(a);
    expect(second.status).toBe(200);
    a.clock.now += 31 * 60_000;
    expect((await a.list()).session).toBeNull();
    const third = await start(a);
    expect(third.status).toBe(200);
    const late = await a.request(
      "POST",
      `/link/${second.body.sessionId}/complete`,
      a.bankResult(),
    );
    // It holds a public token, so the newer link gives way.
    expect(late.body.status).toBe("linked");
    expect(a.count("access_tokens")).toBe(1);
  });

  it("saves a late bank past a newer session that ran out", async () => {
    const a = app();
    const first = await start(a);
    a.clock.now += 31 * 60_000;
    await start(a);
    a.clock.now += 31 * 60_000;
    const late = await a.request(
      "POST",
      `/link/${first.body.sessionId}/complete`,
      a.bankResult(),
    );
    expect(late.body.status).toBe("linked");
  });

  it("still saves a late bank when nothing else has started", async () => {
    const a = app();
    const first = await start(a);
    a.clock.now += 31 * 60_000;
    const late = await a.request(
      "POST",
      `/link/${first.body.sessionId}/complete`,
      a.bankResult(),
    );
    expect(late.body.status).toBe("linked");
  });

  it("lets two links finishing together both succeed, each slot counted once", async () => {
    const a = app();
    let release!: () => void;
    let entered!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const inExchange = new Promise<void>((resolve) => (entered = resolve));
    let exchanges = 0;
    const real = a.fake.fetch;
    const linking = a.service({
      plaid: {
        environment: "production",
        connector: plaidBank({
          environment: "production",
          clientId: CLIENT_ID,
          secret: SECRET,
          lock: { confirmed: () => true, keyMatches: () => true },
          today: () => a.fixture.today,
          log: () => {},
          fetch: async (url, init) => {
            if (
              String(url).endsWith("/item/public_token/exchange") &&
              ++exchanges === 1
            ) {
              entered();
              await held;
            }
            return real(url, init);
          },
        }),
      },
    });
    const first = await linking.createSession("bank");
    a.clock.now += 31 * 60_000;
    const second = await linking.createSession("bank");
    const r1 = a.bankResult({
      institutionId: "ins_1",
      institutionName: "Bank One",
      accounts: [{ name: "Check 1", mask: "1111" }],
    });
    const r2 = a.bankResult({
      institutionId: "ins_2",
      institutionName: "Bank Two",
      accounts: [{ name: "Check 2", mask: "2222" }],
    });
    const p1 = linking.complete(first.sessionId, r1);
    await inExchange;
    const p2 = linking.complete(second.sessionId, r2);
    release();
    const [res1, res2] = await Promise.all([p1, p2]);
    await linking.idle();
    expect(res1.status).toBe("linked");
    expect(res2.status).toBe("linked");
    if (res1.status !== "linked") throw Error("expected linked");
    expect((await a.list()).used).toBe(2);
    expect(a.count("connection_slots")).toBe(2);
    expect(a.count("access_tokens")).toBe(2);

    // A repair completing while another link is exchanging still answers 409 at once.
    const repair = await linking.createRepair(res1.connectionId);
    a.clock.now += 31 * 60_000;
    const third = await linking.createSession("bank");
    let releaseThird!: () => void;
    let enteredThird!: () => void;
    const heldThird = new Promise<void>((resolve) => (releaseThird = resolve));
    const inThird = new Promise<void>((resolve) => (enteredThird = resolve));
    const linking2 = a.service({
      plaid: {
        environment: "production",
        connector: plaidBank({
          environment: "production",
          clientId: CLIENT_ID,
          secret: SECRET,
          lock: { confirmed: () => true, keyMatches: () => true },
          today: () => a.fixture.today,
          log: () => {},
          fetch: async (url, init) => {
            if (String(url).endsWith("/item/public_token/exchange")) {
              enteredThird();
              await heldThird;
            }
            return real(url, init);
          },
        }),
      },
    });
    const p3 = linking2.complete(
      third.sessionId,
      a.bankResult({
        institutionId: "ins_3",
        institutionName: "Bank Three",
        accounts: [{ name: "Check 3", mask: "3333" }],
      }),
    );
    await inThird;
    await expect(linking2.complete(repair.sessionId, {})).rejects.toMatchObject(
      { status: 409 },
    );
    releaseThird();
    expect((await p3).status).toBe("linked");
    await linking2.idle();
  });

  it("expires another open link even when a public token looks like a duplicate", async () => {
    const a = app();
    await a.link();
    const first = await start(a);
    a.clock.now += 31 * 60_000;
    const second = await start(a);
    const dup = await a.request(
      "POST",
      `/link/${first.body.sessionId}/complete`,
      a.bankResult(),
    );
    expect(dup.body.status).toBe("duplicate");
    expect((await a.list()).session).toBeNull();
    const other = await a.request(
      "POST",
      `/link/${second.body.sessionId}/complete`,
      a.bankResult({
        institutionId: "ins_other",
        institutionName: "Second Bank",
        accounts: [{ name: "Second Checking", mask: "9999" }],
      }),
    );
    expect(other.body.status).toBe("linked");
    await a.linking.idle();
    expect((await a.list()).used).toBe(3);
  });

  it("is freed when Plaid cannot make the link token", async () => {
    const a = app();
    a.fake.on("/link/token/create", () =>
      failure("INTERNAL_SERVER_ERROR", "API_ERROR", 500),
    );
    expect((await start(a)).status).toBe(502);
    a.fake.on("/link/token/create", null);
    expect((await start(a)).status).toBe(200);
  });
});

describe("the exchange", () => {
  const unclear: [string, Reply][] = [
    ["a server error", failure("INTERNAL_SERVER_ERROR", "API_ERROR", 500)],
    ["a garbled reply", { status: 200, body: '{"access_token":"acc' }],
    ["half a reply", { status: 200, body: { item_id: "x" } }],
  ];
  it.each(unclear)(
    "marks %s unresolved and never tries again",
    async (_, reply) => {
      const a = app();
      a.fake.on("/item/public_token/exchange", () => reply);
      const linked = await a.link();
      expect(linked.status).toBe(200);
      expect(linked.body).toMatchObject({ status: "unresolved" });
      expect(linked.body.message).toContain("First Platypus Bank");
      expect(linked.body.message).toContain("Plaid Dashboard");
      a.fake.on("/item/public_token/exchange", null);
      const again = await a.request(
        "POST",
        `/link/${linked.session.sessionId}/complete`,
        a.bankResult(),
      );
      expect(again.body).toEqual(linked.body);
      await a.service().start();
      expect(a.exchanges()).toBe(1);
      expect(a.count("access_tokens")).toBe(0);
      expect(a.count("exchange_intents")).toBe(0);
      const list = await a.list();
      expect(list.used).toBe(1);
      expect(list.banks[0]).toMatchObject({
        state: "Unresolved",
        action: null,
        message: linked.body.message,
      });
      const id = linked.body.connectionId;
      expect((await a.request("POST", `/${id}/repair`)).status).toBe(409);
      // Linking the same bank again is asked about first.
      expect((await a.link()).body.status).toBe("duplicate");
    },
  );

  it("keeps the slot when Plaid plainly refuses, and can be tried again", async () => {
    const a = app();
    a.fake.on("/item/public_token/exchange", () =>
      failure("INVALID_PUBLIC_TOKEN", "INVALID_INPUT"),
    );
    const refused = await a.link();
    expect(refused.status).toBe(502);
    expect((await a.list()).banks).toMatchObject([{ status: "unused" }]);
    expect((await a.list()).used).toBe(1);
    expect(a.count("exchange_intents")).toBe(0);
    a.fake.on("/item/public_token/exchange", null);
    const again = await a.request(
      "POST",
      `/link/${refused.session.sessionId}/complete`,
      a.bankResult(),
    );
    expect(again.body.status).toBe("linked");
    expect(a.exchanges()).toBe(2);
    expect((await a.list()).used).toBe(2);
  });

  it("is not sent unless the intent could be written", async () => {
    const a = app();
    a.db.exec(
      "CREATE TRIGGER no_intent BEFORE INSERT ON exchange_intents BEGIN SELECT RAISE(ABORT,'disk full'); END",
    );
    expect((await a.link()).status).toBe(500);
    expect(a.exchanges()).toBe(0);
  });

  it("waits out a database that will not take the token", async () => {
    const block =
      "CREATE TRIGGER busy BEFORE INSERT ON access_tokens BEGIN SELECT RAISE(ABORT,'busy'); END";
    const a = app({
      onStep: (step) => {
        if (step !== "replied") return;
        a.db.exec(block);
        setTimeout(() => a.db.exec("DROP TRIGGER busy"), 30);
      },
    });
    expect((await a.link()).body.status).toBe("linked");
    expect(a.count("access_tokens")).toBe(1);
  });

  it("says so when the token can never be saved", async () => {
    const a = app({ commitRetryMs: 1 });
    a.db.exec(
      "CREATE TRIGGER never BEFORE INSERT ON access_tokens BEGIN SELECT RAISE(ABORT,'no'); END",
    );
    expect((await a.link()).body.status).toBe("unresolved");
    expect(a.count("connections")).toBe(1);
    expect(a.count("connection_slots")).toBe(1);
  });

  it("is waited for when the server stops", async () => {
    const a = app();
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const real = a.fake.fetch;
    const linking = a.service({
      plaid: {
        environment: "sandbox",
        connector: plaidBank({
          environment: "sandbox",
          clientId: CLIENT_ID,
          secret: SECRET,
          today: () => a.fixture.today,
          log: () => {},
          fetch: async (url, init) => {
            if (String(url).endsWith("/exchange")) await held;
            return real(url, init);
          },
        }),
      },
    });
    const { sessionId } = await linking.createSession("bank");
    const done = linking.complete(sessionId, a.bankResult());
    let stopped = false;
    const stopping = linking.stop().then(() => (stopped = true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(stopped).toBe(false);
    release();
    await stopping;
    expect(a.count("access_tokens")).toBe(1);
    expect((await done).status).toBe("linked");
    await expect(linking.createSession("bank")).rejects.toMatchObject({
      status: 503,
    });
    await linking.idle();
  });
});

describe("repair", () => {
  it("keeps the connection and its token, and picks up new accounts", async () => {
    const a = app();
    const { body } = await a.link();
    const id = body.connectionId;
    const token = credentials(a.db, a.key).accessToken(id);
    a.fake.on("/transactions/sync", () => failure("ITEM_LOGIN_REQUIRED"));
    await a.sync.sync(id);
    expect((await a.list()).banks[0]).toMatchObject({
      state: "Sign in again",
      action: "Repair",
    });
    const repair = await a.request("POST", `/${id}/repair`);
    expect(a.fake.calls("/link/token/create").at(-1)?.body).toMatchObject({
      access_token: token,
      update: { account_selection_enabled: true },
      transactions: { days_requested: 730 },
    });
    a.fake.on("/transactions/sync", null);
    const saved = a.fixture.endpoints["/accounts/get"];
    a.fake.on("/accounts/get", () => ({
      status: 200,
      body: {
        ...saved,
        accounts: [
          ...saved.accounts,
          { ...saved.accounts[0], account_id: "added", name: "Added" },
        ],
      },
    }));
    const done = await a.request(
      "POST",
      `/link/${repair.body.sessionId}/complete`,
      {},
    );
    expect(done.body).toEqual({ status: "repaired", connectionId: id });
    await a.linking.idle();
    const now = await a.list();
    expect(now.used).toBe(1);
    expect(now.banks).toHaveLength(1);
    expect(now.banks[0].accounts).toContain("Added");
    expect(now.banks[0].state).toBe("Up to date");
    expect(a.exchanges()).toBe(1);
    expect(credentials(a.db, a.key).accessToken(id)).toBe(token);
    const again = await a.request(
      "POST",
      `/link/${repair.body.sessionId}/complete`,
      {},
    );
    expect(again.body).toEqual(done.body);
  });

  it.each([
    ["2026-03-20T12:00:00Z", "Consent ends in 10 days", "Renew consent"],
    ["2026-03-11T12:00:00Z", "Consent ends in 1 day", "Renew consent"],
    ["2026-04-09T12:00:00Z", "Consent ends in 30 days", "Renew consent"],
    ["2026-04-09T12:00:01Z", "Up to date", "Sync"],
    ["2026-03-10T12:00:00Z", "Consent expired", "Renew consent"],
    ["2026-03-09T12:00:00Z", "Consent expired", "Renew consent"],
    ["2026-05-20T12:00:00Z", "Up to date", "Sync"],
  ])("warns of consent ending %s", async (time, state, action) => {
    const a = app();
    await a.link();
    a.db.prepare("UPDATE connections SET consent_expires_at=?").run(time);
    expect((await a.list()).banks[0]).toMatchObject({ state, action });
  });

  it("reports an expired consent as that", async () => {
    const a = app();
    const { body } = await a.link();
    a.fake.on("/transactions/sync", () =>
      failure("ITEM_LOGIN_REQUIRED", "ITEM_ERROR", 400, {
        error_code_reason: "OAUTH_CONSENT_EXPIRED",
      }),
    );
    await a.sync.sync(body.connectionId);
    expect((await a.list()).banks[0].status).toBe("consentExpired");
  });
});

describe("ending a connection", () => {
  it("disconnects without a call, keeps history, and can come back", async () => {
    const a = app();
    const { body } = await a.link();
    const history = a.count("transactions");
    const calls = a.fake.requests.length;
    await a.request("POST", `/${body.connectionId}/disconnect`);
    await a.sync.sync();
    await a.sync.sync(body.connectionId);
    await a.service().start();
    await a.sync.sync(body.connectionId);
    expect(a.fake.requests).toHaveLength(calls);
    expect(a.count("transactions")).toBe(history);
    expect(a.count("access_tokens")).toBe(1);
    expect((await a.list()).banks[0].state).toBe("Disconnected");
    const repair = await a.request("POST", `/${body.connectionId}/repair`);
    await a.request("POST", `/link/${repair.body.sessionId}/complete`, {});
    await a.linking.idle();
    expect((await a.list()).banks[0].state).toBe("Up to date");
  });

  it("removes for good only for the typed name", async () => {
    const a = app();
    const { body } = await a.link();
    const path = `/${body.connectionId}/remove`;
    const history = a.count("transactions");
    const wrong = await a.request("POST", path, { name: "First Bank" });
    expect(wrong.status).toBe(400);
    expect(a.fake.calls("/item/remove")).toEqual([]);
    const done = await a.request("POST", path, {
      name: "First Platypus Bank",
    });
    expect(done.status).toBe(200);
    expect(done.body.message).toContain("slot is not returned");
    expect(a.fake.calls("/item/remove")).toHaveLength(1);
    expect(a.count("access_tokens")).toBe(0);
    expect(a.count("transactions")).toBe(history);
    expect(a.rows("SELECT 1 FROM accounts WHERE closed_date IS NULL")).toEqual(
      [],
    );
    expect(await a.list()).toMatchObject({ banks: [], used: 1 });
    expect((await a.request("POST", path, { name: "x" })).status).toBe(404);
  });

  it("says Plaid was not called where there is no token", async () => {
    const a = app();
    a.fake.on("/item/public_token/exchange", () => ({ status: 500, body: "" }));
    const { body } = await a.link();
    const done = await a.request("POST", `/${body.connectionId}/remove`, {
      name: "First Platypus Bank",
    });
    expect(done.body.message).toContain("Plaid was not called");
    expect(a.fake.calls("/item/remove")).toEqual([]);
  });

  it("keeps a bank's name when Plaid stops giving it", async () => {
    const a = app();
    const { body } = await a.link();
    const saved = a.fixture.endpoints["/item/get"];
    a.fake.on("/item/get", () => ({
      status: 200,
      body: {
        ...saved,
        item: {
          ...saved.item,
          institution_id: null,
          institution_name: null,
        },
      },
    }));
    expect((await a.sync.sync(body.connectionId))[0]?.ok).toBe(true);
    expect(a.rows("SELECT name, institution_id i FROM connections")).toEqual([
      { name: "First Platypus Bank", i: "ins_109508" },
    ]);
  });

  it("keeps the token when Plaid cannot remove the Item", async () => {
    const a = app();
    const { body } = await a.link();
    const path = `/${body.connectionId}/remove`;
    const name = "First Platypus Bank";
    a.fake.on("/item/remove", () =>
      failure("INTERNAL_SERVER_ERROR", "API_ERROR", 500),
    );
    expect((await a.request("POST", path, { name })).status).toBe(502);
    expect(a.count("access_tokens")).toBe(1);
    expect((await a.sync.sync(body.connectionId))[0]?.ok).toBe(true);
    a.fake.on("/item/remove", () => failure("ITEM_NOT_FOUND"));
    expect((await a.request("POST", path, { name })).status).toBe(200);
    expect(a.count("access_tokens")).toBe(0);
  });
});

it("never puts a token or secret where it can be read", async () => {
  const spies = (["log", "warn", "error", "info", "debug"] as const).map(
    (name) => vi.spyOn(console, name).mockImplementation(() => {}),
  );
  const a = app();
  const tokens: string[] = [];
  const make = a.bankResult;
  const result = (extra: object = {}) => {
    const made = make(extra);
    tokens.push(made.publicToken);
    return made;
  };
  const session = async () =>
    (await a.request("POST", "/link", { product: "bank" })).body.sessionId;
  /** Plaid at its worst: every secret it was sent comes back in the error. */
  const echo = (body: Record<string, unknown>) =>
    failure("ECHO", "ITEM_ERROR", 400, {
      error_message: `${JSON.stringify(body)} ${SECRET} ${CLIENT_ID}`,
    });

  const linked = await a.request(
    "POST",
    `/link/${await session()}/complete`,
    result(),
  );
  await a.linking.idle();
  const id = linked.body.connectionId;
  for (const path of [
    "/transactions/sync",
    "/link/token/create",
    "/item/remove",
  ])
    a.fake.on(path, echo);
  await a.sync.sync(id);
  await a.request("POST", `/${id}/repair`);
  await a.request("POST", `/${id}/remove`, { name: "First Platypus Bank" });
  a.fake.on("/link/token/create", null);

  a.fake.on("/item/public_token/exchange", echo);
  const other = { institutionId: "ins_2", institutionName: "Second Bank" };
  await a.request("POST", `/link/${await session()}/complete`, result(other));
  a.fake.on("/item/public_token/exchange", (body) => ({
    status: 500,
    body: `<html>${JSON.stringify(body)}`,
  }));
  await a.request("POST", `/link/${await session()}/complete`, result(other));
  a.fake.on("/item/public_token/exchange", null);
  a.db.exec(
    "CREATE TRIGGER never BEFORE INSERT ON access_tokens BEGIN SELECT RAISE(ABORT,'no'); END",
  );
  const third = { institutionId: "ins_3", institutionName: "Third Bank" };
  await a.request("POST", `/link/${await session()}/complete`, result(third));
  await a.request("POST", "/link/nothing/complete", result());
  await a.request("POST", "/link", { product: result().publicToken });
  await a.list();

  const secrets = [
    SECRET,
    CLIENT_ID,
    ...tokens,
    // Every token the fake made starts so.
    "access-sandbox-fake",
    "public-sandbox-fake",
    a.key.toString("base64"),
    checkCode(a.key),
  ];
  const files = ["", "-wal"].map((suffix) => a.db.name + suffix);
  const seen = [
    ...a.logs,
    ...a.replies,
    ...spies.flatMap((spy) => spy.mock.calls.map((call) => inspect(call))),
    ...files.filter(existsSync).map((file) => readFileSync(file, "latin1")),
    JSON.stringify(a.rows("SELECT * FROM audit_log")),
    JSON.stringify(a.rows("SELECT * FROM connections")),
  ].join("\n");
  spies.forEach((spy) => spy.mockRestore());
  expect(a.logs.join()).toContain("[redacted]");
  expect(a.replies.length).toBeGreaterThan(10);
  for (const secret of secrets) expect(seen).not.toContain(secret);
});

describe("a change of PLAID_ENV", () => {
  const sandbox = (a: ReturnType<typeof app>) =>
    a.service({
      plaid: {
        environment: "sandbox",
        connector: plaidBank({
          environment: "sandbox",
          clientId: CLIENT_ID,
          secret: SECRET,
          fetch: a.fake.fetch,
          today: () => a.fixture.today,
          log: () => {},
        }),
      },
    });

  it("never sends a real bank's token or link to Sandbox", async () => {
    const a = app();
    const { body } = await a.link();
    const open = await a.linking.createSession("bank");
    await a.sync.unregister(body.connectionId);
    const other = sandbox(a);
    const calls = a.fake.requests.length;
    await other.start();
    expect((await a.sync.sync(body.connectionId))[0]?.ok).toBe(false);
    await expect(other.createRepair(body.connectionId)).rejects.toMatchObject({
      status: 409,
    });
    await expect(
      other.remove(body.connectionId, "First Platypus Bank"),
    ).rejects.toMatchObject({ status: 409 });
    // The failed removal must not have handed the token to Sandbox.
    expect((await a.sync.sync(body.connectionId))[0]?.ok).toBe(false);
    await expect(
      other.complete(open.sessionId, a.bankResult()),
    ).rejects.toMatchObject({ status: 409 });
    expect(a.fake.requests).toHaveLength(calls);
  });

  it("leaves an interrupted link for the environment it belongs to", async () => {
    const stop = (step: string) => {
      if (step === "intent") throw Error("stopped");
    };
    const a = app({ onStep: stop });
    const other = a.service({
      onStep: undefined,
      plaid: {
        environment: "sandbox",
        connector: plaidBank({
          environment: "sandbox",
          clientId: CLIENT_ID,
          secret: SECRET,
          fetch: a.fake.fetch,
          today: () => a.fixture.today,
          log: () => {},
        }),
      },
    });
    const oldSandbox = await other.createSession("bank");
    a.clock.now += 31 * 60_000;
    await a.link().catch(() => {});
    expect(a.count("exchange_intents")).toBe(1);
    await other.start();
    expect(a.exchanges()).toBe(0);
    // Completing an older sandbox link must not delete the production intent.
    const linked = await other.complete(
      oldSandbox.sessionId,
      a.bankResult({
        institutionId: "ins_sandbox",
        institutionName: "Sandbox Bank",
        accounts: [{ name: "Sandbox Checking", mask: "8888" }],
      }),
    );
    expect(linked.status).toBe("linked");
    await other.idle();
    expect(a.count("exchange_intents")).toBe(1);
    await a.service({ onStep: undefined }).start();
    await a.linking.idle();
    expect(a.exchanges()).toBe(2);
    expect(a.count("exchange_intents")).toBe(0);
    expect(a.count("access_tokens")).toBe(2);
  });

  it("gives a late public token its full half hour after a restart", async () => {
    const a = app({
      onStep: (step) => {
        if (step === "intent") throw Error("stopped");
      },
    });
    const session = await a.linking.createSession("bank");
    a.clock.now += 29 * 60_000;
    await a.linking.complete(session.sessionId, a.bankResult()).catch(() => {});
    a.clock.now += 2 * 60_000;
    const next = a.service({ onStep: undefined });
    await expect(next.createSession("bank")).rejects.toMatchObject({
      status: 409,
    });
    await next.start();
    expect(a.exchanges()).toBe(1);
    expect(a.count("access_tokens")).toBe(1);
  });

  it("drops an interrupted link whose public token has died", async () => {
    const a = app({
      onStep: () => {
        throw Error("stopped");
      },
    });
    await a.link().catch(() => {});
    a.clock.now += 30 * 60_000;
    await a.service({ onStep: undefined }).start();
    expect(a.exchanges()).toBe(0);
    expect(a.count("exchange_intents")).toBe(0);
  });
});

describe("requests that cannot be", () => {
  it("counts the slot even when the server is stopping", async () => {
    const a = app();
    const { sessionId } = await a.linking.createSession("bank");
    await a.linking.stop();
    await expect(
      a.linking.complete(sessionId, a.bankResult()),
    ).rejects.toMatchObject({ status: 503 });
    expect((await a.list()).used).toBe(1);
  });

  it("refuses them without a call to Plaid", async () => {
    const a = app();
    const none = await a.request("POST", "/link/none/complete", {});
    expect(none.status).toBe(404);
    expect((await a.request("DELETE", "/link/none")).status).toBe(404);
    const session = await a.request("POST", "/link", {
      product: "investment",
    });
    expect(a.fake.requests[0]?.body.products).toEqual(["investments"]);
    const path = `/link/${session.body.sessionId}/complete`;
    expect((await a.request("POST", path, {})).status).toBe(400);
    expect(a.exchanges()).toBe(0);
  });

  it("does not take a second completion while the first is away", async () => {
    const statuses: number[] = [];
    let second: Promise<unknown> | undefined;
    const a = app({
      onStep: (step) => {
        if (step !== "sent") return;
        const id = a.rows("SELECT id FROM link_sessions")[0].id;
        second = a.linking
          .complete(id, a.bankResult())
          .catch((error) => statuses.push(error.status));
        expect(() => a.linking.cancel(id)).toThrow("being linked");
      },
    });
    expect((await a.link()).body.status).toBe("linked");
    await second;
    expect(statuses).toEqual([409]);
    expect(a.exchanges()).toBe(1);
  });

  it("forgets a removed bank when looking for duplicates", async () => {
    const a = app();
    const { body } = await a.link();
    await a.request("POST", `/${body.connectionId}/remove`, {
      name: "First Platypus Bank",
    });
    expect((await a.link()).body.status).toBe("linked");
    expect((await a.list()).used).toBe(2);
  });

  it("has nothing to disconnect where a link never finished", async () => {
    const a = app();
    a.fake.on("/item/public_token/exchange", () => ({
      status: 500,
      body: "",
    }));
    const { body } = await a.link();
    const response = await a.request(
      "POST",
      `/${body.connectionId}/disconnect`,
    );
    expect(response.status).toBe(409);
  });
});

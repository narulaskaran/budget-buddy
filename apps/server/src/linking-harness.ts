// Test set-up: the real app, database and Plaid connector over a fake Plaid.
import { join } from "node:path";
import { plaidBank, type PlaidEnvironment } from "@budget-buddy/connectors";
import {
  fakePlaid,
  readFixture,
} from "../../../packages/connectors/test/plaid/fake.ts";
import { productionLock } from "@budget-buddy/db/connections";
import { checkCode, loadKey } from "@budget-buddy/db/secrets";
import { createApp } from "./app.ts";
import { createLinking, type LinkingOptions } from "./linking.ts";
import { createSync } from "./sync.ts";
import { headers, withApp } from "./test-app.ts";

export const CLIENT_ID = "client-id-5f1c9a";
export const SECRET = "plaid-secret-8b2e4d";

export function harness(
  given: {
    environment?: PlaidEnvironment | null;
    unlocked?: boolean;
  } & Partial<LinkingOptions> = {},
) {
  const { environment = "production", unlocked = true, ...overrides } = given;
  const base = withApp();
  const { db, dir } = base;
  const key = loadKey(join(dir, "secret.key"), undefined);
  const fixture = readFixture();
  const fake = fakePlaid(fixture);
  const logs = base.logs;
  const log = (line: string) => logs.push(line);
  const clock = { now: Date.parse(fixture.today + "T12:00:00Z") };
  const backups = { count: 0 };
  const secrets = [SECRET, CLIENT_ID];
  const sync = createSync({
    db,
    file: db.name,
    today: () => fixture.today,
    now: () => clock.now,
    worker: false,
    secrets,
    log,
  });
  /** A linking service as a fresh process would build it. */
  const service = (extra: Partial<LinkingOptions> = {}) =>
    createLinking({
      db,
      key,
      plaid: environment
        ? {
            environment,
            connector: plaidBank({
              environment,
              clientId: CLIENT_ID,
              secret: SECRET,
              lock: productionLock(db, key),
              fetch: fake.fetch,
              today: () => fixture.today,
              log,
            }),
          }
        : undefined,
      sync,
      afterLink: () => backups.count++,
      today: () => fixture.today,
      now: () => clock.now,
      secrets,
      log,
      commitRetryMs: 20,
      ...overrides,
      ...extra,
    });
  const linking = service();
  const app = createApp({
    db,
    today: () => fixture.today,
    allowedHosts: [],
    version: "0",
    dataMode: environment ?? "mock",
    plaidKeysSet: environment !== null,
    secretKeySet: true,
    webRoot: join(dir, "web"),
    log,
    secrets,
    sync,
    linking,
  });
  if (unlocked) linking.unlock(checkCode(key));

  /** Every response body, for the test that searches them for secrets. */
  const replies: string[] = [];
  async function request(method: string, path: string, body?: unknown) {
    const response = await app.request("/api/v1/connections" + path, {
      method,
      headers: headers({
        origin: "http://localhost",
        "content-type": "application/json",
      }),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    replies.push(text);
    return { status: response.status, body: JSON.parse(text) };
  }

  const bankResult = (extra: object = {}) => ({
    publicToken: fake.publicToken(),
    institutionId: "ins_109508",
    institutionName: "First Platypus Bank",
    accounts: [{ name: "Plaid Checking", mask: "0000" }],
    ...extra,
  });

  async function link(extra: object = {}) {
    const session = await request("POST", "/link", { product: "bank" });
    if (session.status !== 200) throw Error(JSON.stringify(session.body));
    const result = await request(
      "POST",
      `/link/${session.body.sessionId}/complete`,
      bankResult(extra),
    );
    await linking.idle();
    return { session: session.body, ...result };
  }

  const rows = (query: string) => db.prepare(query).all() as any[];
  const count = (table: string) =>
    db.prepare(`SELECT count(*) FROM ${table}`).pluck().get() as number;

  return {
    ...base,
    key,
    fake,
    fixture,
    clock,
    backups,
    sync,
    linking,
    service,
    request,
    replies,
    bankResult,
    link,
    rows,
    count,
    list: async () => (await request("GET", "")).body,
    exchanges: () => fake.calls("/item/public_token/exchange").length,
    async close() {
      await linking.stop();
      await sync.stop();
      await linking.idle();
      base.close();
    },
  };
}

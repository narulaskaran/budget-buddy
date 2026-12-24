// The real server with linking switched on, over a Plaid that answers from a
// file, and a stand-in for the window Plaid opens in the browser.
import { once } from "node:events";
import { rmSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Page } from "@playwright/test";
import { createApp, serve } from "../../apps/server/src/app.ts";
import { createMail } from "../../apps/server/src/mail.ts";
import { createWebhooks } from "../../apps/server/src/webhooks.ts";
import { createLearning } from "../../apps/server/src/learning.ts";
import { createLinking } from "../../apps/server/src/linking.ts";
import { createSync } from "../../apps/server/src/sync.ts";
import {
  gmail,
  plaidBank,
  type PlaidEnvironment,
} from "../../packages/connectors/src/index.ts";
import {
  cashOut,
  fakeGoogle,
  paid,
  received,
} from "../../packages/connectors/test/gmail/fake.ts";
import {
  fakePlaid,
  readFixture,
} from "../../packages/connectors/test/plaid/fake.ts";
import { productionLock } from "../../packages/db/src/connections.ts";
import { checkCode } from "../../packages/db/src/secrets.ts";
import { start } from "../../packages/db/src/storage.ts";
import { makeTempDir } from "../../tools/temp-run.ts";

export async function bankServer(environment: PlaidEnvironment = "production") {
  const dir = makeTempDir("buddy-bank-");
  const store = start({
    file: join(dir, "example.db"),
    backups: join(dir, "backups"),
  });
  const { db, key } = store;
  const fixture = readFixture();
  const plaid = fakePlaid(fixture);
  const today = () => fixture.today;
  const log = () => {};
  const secrets = ["plaid-secret-example"];
  const sync = createSync({ db, file: db.name, today, worker: false, log });
  const linking = createLinking({
    db,
    key,
    plaid: {
      environment,
      connector: plaidBank({
        environment,
        clientId: "client-example",
        secret: secrets[0]!,
        lock: productionLock(db, key),
        fetch: plaid.fetch,
        today,
        log,
      }),
    },
    sync,
    afterLink: () => {},
    today,
    secrets,
    log,
    commitRetryMs: 20,
  });
  const google = fakeGoogle([
    paid("1", "2026-02-10T12:00:00Z", "Alex Example", 42, "Dinner"),
    received("2", "2026-02-11T12:00:00Z", "Robin Sample", 30, "Tickets"),
    cashOut("3", "2026-02-12T12:00:00Z", 30),
  ]);
  const mail = createMail({
    db,
    key,
    timeZone: "UTC",
    gmail: gmail({ fetch: google.fetch }),
    log,
  });
  const webhooks = createWebhooks({ db, key, dateOf: today, log });
  const learning = createLearning({ db, log });
  const app = createApp({
    db,
    today,
    allowedHosts: [],
    version: "0.0.0",
    dataMode: environment,
    plaidKeysSet: true,
    secretKeySet: true,
    webRoot: resolve(import.meta.dirname, "../../apps/web/dist"),
    log,
    secrets,
    sync,
    linking,
    mail,
    webhooks,
    learning,
  });
  const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw Error("Missing TCP address");
  return {
    url: `http://127.0.0.1:${address.port}`,
    db,
    plaid,
    linking,
    google,
    webhooks,
    learning,
    code: checkCode(key),
    async close() {
      if ("closeAllConnections" in server) server.closeAllConnections();
      server.close();
      await linking.stop();
      await mail.stop();
      await webhooks.stop();
      await learning.stop();
      await sync.stop();
      await linking.idle();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export type BankServer = Awaited<ReturnType<typeof bankServer>>;

/** Answers for cdn.plaid.com with a script that waits to be told the ending. */
export async function plaidWindow(page: Page) {
  await page.route("https://cdn.plaid.com/**", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.Plaid = { create: (options) => ({
        open() { window.__link = options; },
        destroy() { if (window.__link === options) delete window.__link; },
      }) };`,
    }),
  );
  type Held = {
    __link?: {
      token: string;
      onSuccess: (token: string, metadata: object) => void;
      onExit: (error: object | null) => void;
    };
  };
  const opened = () =>
    page.waitForFunction(() => !!(window as unknown as Held).__link);
  return {
    async signIn(
      publicToken: string,
      name = "First Platypus Bank",
      mask = "0000",
    ) {
      await opened();
      await page.evaluate(
        ([token, name, mask]) =>
          (window as unknown as Held).__link!.onSuccess(token!, {
            institution: {
              institution_id:
                name === "First Platypus Bank" ? "ins_109508" : "ins_109511",
              name,
            },
            accounts: [{ id: "a", name: "Plaid Checking", mask }],
          }),
        [publicToken, name, mask],
      );
    },
    async leave(message?: string) {
      await opened();
      await page.evaluate(
        (text) =>
          (window as unknown as Held).__link!.onExit(
            text ? { display_message: text } : null,
          ),
        message,
      );
    },
  };
}

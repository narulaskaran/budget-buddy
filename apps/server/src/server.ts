// The running server's data: the real database or the demo one, never both
// open. Switching builds the other one first, then swaps.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { plaidBank } from "@budget-buddy/connectors";
import { productionLock } from "@budget-buddy/db/connections";
import { settlePayments } from "@budget-buddy/db/payments";
import { start } from "@budget-buddy/db/storage";
import { createApp, type App } from "./app.ts";
import { backUpAfterLink, backupService } from "./backups.ts";
import { calendarToday, daily, type config } from "./config.ts";
import { openDemo } from "./demo.ts";
import { ApiError } from "./errors.ts";
import { createLearning } from "./learning.ts";
import { createLinking } from "./linking.ts";
import { createMail } from "./mail.ts";
import { createSync } from "./sync.ts";
import { createWebhooks } from "./webhooks.ts";

interface Running {
  demo: boolean;
  app: App;
  hasBank: () => boolean;
  /** Plaid's window is open, or its answer is on the way. */
  isLinking: () => boolean;
  close: () => Promise<void>;
}

export async function createServer(settings: ReturnType<typeof config>) {
  const { paths } = settings;
  const data = dirname(paths.file);
  const demoDir = join(data, "demo");
  // Remembers a demo chosen on the first screen across restarts.
  const marker = join(data, "demo-on");
  const today = () => calendarToday(settings.timeZone);
  const keyFile = join(data, "secret.key");
  const version = JSON.parse(
    readFileSync(resolve(import.meta.dirname, "../package.json"), "utf8"),
  ).version as string;

  async function run(demo: boolean): Promise<Running> {
    // The demo has no way to reach Plaid or backups: only the real database gets them.
    const { store, sync, linking, mail, webhooks, learning, backups } = demo
      ? {
          ...(await openDemo(demoDir, today)),
          linking: undefined,
          mail: undefined,
          webhooks: undefined,
          learning: undefined,
          backups: undefined,
        }
      : openReal();
    try {
      const save = demo ? undefined : daily(store.daily);
      void save?.();
      const timer = save && setInterval(() => void save(), 3600000);
      const app = createApp({
        db: store.db,
        // Demo data is made up again each time, so it has no backups.
        backups,
        today,
        allowedHosts: settings.allowedHosts,
        appOrigin: settings.appOrigin,
        version: version ?? "0.0.0",
        dataMode: demo ? "demo" : settings.dataMode,
        plaidKeysSet: settings.plaidKeysSet,
        secretKeySet: Boolean(paths.secret) || existsSync(keyFile),
        secrets: secrets(),
        sync,
        linking,
        mail,
        webhooks,
        learning,
        setDemo,
      });
      // Tokens are handed to sync before its first run.
      void linking
        ?.start()
        .catch(() =>
          console.error("Could not finish an interrupted bank link."),
        );
      sync.start();
      mail?.start();
      webhooks?.start();
      learning?.start();
      return {
        demo,
        app,
        hasBank: () =>
          Boolean(
            store.db
              .prepare("SELECT 1 FROM connections WHERE deleted_at IS NULL")
              .get(),
          ),
        isLinking: () => Boolean(linking?.list().session),
        async close() {
          clearInterval(timer);
          // An exchange under way is saved before the database closes.
          await linking?.stop();
          await mail?.stop();
          await webhooks?.stop();
          await learning?.stop();
          await sync.stop();
          await linking?.idle();
          // A copy being made is finished first.
          await store.idle();
          store.close();
        },
      };
    } catch (error) {
      // Nothing else will close it, and its lock would refuse the next try.
      await sync.stop();
      store.close();
      throw error;
    }
  }

  function secrets() {
    return [
      paths.secret,
      process.env.PLAID_SECRET,
      process.env.PLAID_CLIENT_ID,
      existsSync(keyFile) ? readFileSync(keyFile, "utf8").trim() : "",
    ].filter((value): value is string => Boolean(value));
  }

  function openReal() {
    const store = start(paths);
    try {
      settlePayments(store.db, today());
    } catch (error) {
      store.close();
      throw error;
    }
    const backups = backupService(store);
    const sync = createSync({
      db: store.db,
      file: store.db.name,
      today,
      secrets: secrets(),
      log: (line) => console.log(line),
    });
    const environment = settings.dataMode;
    const linking = createLinking({
      db: store.db,
      key: store.key,
      plaid:
        settings.plaidKeysSet &&
        (environment === "sandbox" || environment === "production")
          ? {
              environment,
              connector: plaidBank({
                environment,
                clientId: process.env.PLAID_CLIENT_ID!,
                secret: process.env.PLAID_SECRET!,
                lock: productionLock(store.db, store.key),
                today,
              }),
            }
          : undefined,
      sync,
      afterLink: () => backUpAfterLink(backups),
      today,
      secrets: secrets(),
      blocked: () => switchingToDemo,
    });
    const mail = createMail({
      db: store.db,
      key: store.key,
      timeZone: settings.timeZone,
      waitForWrite: sync.waitForWrite,
    });
    const webhooks = createWebhooks({
      db: store.db,
      key: store.key,
      dateOf: (at) => calendarToday(settings.timeZone, at),
      waitForWrite: sync.waitForWrite,
    });
    const learning = createLearning({
      db: store.db,
      waitForWrite: sync.waitForWrite,
    });
    return { store, sync, linking, mail, webhooks, learning, backups };
  }

  // One switch at a time.
  let switching: Promise<void> = Promise.resolve();
  let switchingToDemo = false;
  function setDemo(demo: boolean) {
    const result = switching.then(async () => {
      if (current.demo === demo) return;
      if (!demo && settings.demo)
        throw new ApiError(
          409,
          "conflict",
          "DATA_MODE=demo keeps this server on demo data.",
        );
      const guard = () => {
        if (demo && current.hasBank())
          throw new ApiError(
            409,
            "conflict",
            "A bank is already linked, so demo data is not offered.",
          );
        if (demo && current.isLinking())
          throw new ApiError(
            409,
            "conflict",
            "A bank is being linked. Finish or cancel that first.",
          );
      };
      guard();
      if (demo) switchingToDemo = true;
      let next: Running | undefined;
      try {
        next = await run(demo);
        guard();
        if (demo) writeFileSync(marker, "");
        else rmSync(marker, { force: true });
      } catch (error) {
        await next?.close();
        throw error;
      } finally {
        if (demo) switchingToDemo = false;
      }
      const old = current;
      current = next;
      await old.close();
    });
    switching = result.catch(() => {});
    return result;
  }

  let current = await run(settings.demo || existsSync(marker));
  return {
    fetch: (request: Request, env: unknown) =>
      current.app.fetch(request, env as never),
    close: () => switching.then(() => current.close()),
  };
}

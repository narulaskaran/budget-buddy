// The running server's data: the real database or the demo one, never both
// open. Switching builds the other one first, then swaps.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { start } from "@budget-buddy/db/storage";
import { createApp, type App } from "./app.ts";
import { backupService } from "./backups.ts";
import { calendarToday, daily, type config } from "./config.ts";
import { openDemo } from "./demo.ts";
import { ApiError } from "./errors.ts";
import { createSync } from "./sync.ts";

interface Running {
  demo: boolean;
  app: App;
  hasBank: () => boolean;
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
    const opened = demo ? await openDemo(demoDir, today) : openReal();
    const { store, sync } = opened;
    const save = demo ? undefined : daily(opened.store.daily);
    void save?.();
    const timer = save && setInterval(() => void save(), 3600000);
    const app = createApp({
      db: store.db,
      // Demo data is made up again each time, so it has no backups.
      backups: opened.backups,
      today,
      allowedHosts: settings.allowedHosts,
      appOrigin: settings.appOrigin,
      version: version ?? "0.0.0",
      dataMode: demo ? "demo" : settings.dataMode,
      plaidKeysSet: settings.plaidKeysSet,
      secretKeySet: Boolean(paths.secret) || existsSync(keyFile),
      secrets: secrets(),
      sync,
      setDemo,
    });
    sync.start();
    return {
      demo,
      app,
      hasBank: () =>
        Boolean(
          store.db
            .prepare("SELECT 1 FROM connections WHERE deleted_at IS NULL")
            .get(),
        ),
      async close() {
        clearInterval(timer);
        await sync.stop();
        // A copy being made is finished first.
        await opened.idle?.();
        store.close();
      },
    };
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
    const sync = createSync({
      db: store.db,
      file: store.db.name,
      today,
      secrets: secrets(),
      log: (line) => console.log(line),
    });
    return { store, sync, backups: backupService(store), idle: store.idle };
  }

  // One switch at a time.
  let switching: Promise<void> = Promise.resolve();
  function setDemo(demo: boolean) {
    const result = switching.then(async () => {
      if (current.demo === demo) return;
      if (!demo && settings.demo)
        throw new ApiError(
          409,
          "conflict",
          "DATA_MODE=demo keeps this server on demo data.",
        );
      if (demo && current.hasBank())
        throw new ApiError(
          409,
          "conflict",
          "A bank is already linked, so demo data is not offered.",
        );
      const next = await run(demo);
      if (demo) writeFileSync(marker, "");
      else rmSync(marker, { force: true });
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

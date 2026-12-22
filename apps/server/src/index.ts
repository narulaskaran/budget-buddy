import { serve } from "@hono/node-server";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createApp } from "./app.ts";
import { bindWarning, calendarToday, config, daily } from "./config.ts";
import { start, restore, backup } from "@budget-buddy/db/storage";
import { createSync } from "./sync.ts";
import { open } from "@budget-buddy/db/database";
import { loadKey, checkCode, verifyKey } from "@budget-buddy/db/secrets";

function main() {
  const settings = config(process.env);
  const { port, hostname, paths } = settings;
  const [command = "serve", source] = process.argv.slice(2);
  if (command === "restore") {
    if (!source) throw Error("Supply the path to a backup file.");
    const aside = restore(paths, source);
    console.log(
      "Restored backup.",
      aside ? "Previous database saved at " + aside : "",
    );
    return;
  }
  if (["key", "backup"].includes(command)) {
    const key = loadKey(join(dirname(paths.file), "secret.key"), paths.secret);
    const db = open(paths.file, true);
    try {
      verifyKey(db, key);
      console.log(
        command === "key"
          ? key.toString("base64") + "\nCheck code: " + checkCode(key)
          : backup(db, paths),
      );
    } finally {
      db.close();
    }
    return;
  }
  if (command === "start-fresh") {
    start(paths, undefined, true).close();
    return;
  }
  if (command !== "serve")
    throw Error("Expected serve, key, start-fresh, backup or restore.");
  const store = start(paths);
  const warning = bindWarning(settings.bindAddress);
  if (warning) console.warn(warning);
  const save = daily(store.daily);
  save();
  const timer = setInterval(save, 3600000);
  const keyFile = join(dirname(paths.file), "secret.key");
  const secrets = [
    paths.secret,
    process.env.PLAID_SECRET,
    process.env.PLAID_CLIENT_ID,
    existsSync(keyFile) ? readFileSync(keyFile, "utf8").trim() : "",
  ].filter((value): value is string => Boolean(value));
  const version = JSON.parse(
    readFileSync(resolve(import.meta.dirname, "../package.json"), "utf8"),
  ).version as string;
  const sync = createSync({
    db: store.db,
    file: store.db.name,
    today: () => calendarToday(settings.timeZone),
    secrets,
    log: (line) => console.log(line),
  });
  const app = createApp({
    db: store.db,
    today: () => calendarToday(settings.timeZone),
    allowedHosts: settings.allowedHosts,
    appOrigin: settings.appOrigin,
    version: version ?? "0.0.0",
    dataMode: settings.dataMode,
    plaidKeysSet: settings.plaidKeysSet,
    secretKeySet: Boolean(paths.secret) || existsSync(keyFile),
    secrets,
    sync,
  });
  sync.start();
  const server = serve({ fetch: app.fetch, hostname, port });
  for (const signal of ["SIGTERM", "SIGINT"]) {
    process.once(signal, () => {
      clearInterval(timer);
      server.close();
      void sync.stop().finally(() => store.close());
      if ("closeAllConnections" in server)
        setTimeout(() => server.closeAllConnections(), 1000).unref();
    });
  }
}
try {
  main();
} catch (error) {
  console.error(
    error instanceof Error ? error.message : "Unable to start Budget Buddy.",
  );
  process.exitCode = 1;
}

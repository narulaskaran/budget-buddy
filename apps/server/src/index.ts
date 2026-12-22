import { serve } from "@hono/node-server";
import { dirname, join } from "node:path";
import { app } from "./app.ts";
import { config, daily } from "./config.ts";
import { start, restore, backup } from "@budget-buddy/db/storage";
import { open } from "@budget-buddy/db/database";
import { loadKey, checkCode, verifyKey } from "@budget-buddy/db/secrets";

function main() {
  const { port, hostname, paths } = config(process.env);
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
  if (process.env.BIND_ADDRESS === "0.0.0.0")
    console.warn(
      "Warning: published on all IPv4 interfaces without authentication.",
    );
  const save = daily(store.daily);
  save();
  const timer = setInterval(save, 3600000);
  const server = serve({ fetch: app.fetch, hostname, port });
  for (const signal of ["SIGTERM", "SIGINT"]) {
    process.once(signal, () => {
      clearInterval(timer);
      server.close(() => store.close());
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

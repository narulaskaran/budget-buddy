import { serve } from "@hono/node-server";
import { dirname, join } from "node:path";
import { bindWarning, checkFolders, config, listenError } from "./config.ts";
import { createServer } from "./server.ts";
import { start, restore, backup } from "@budget-buddy/db/storage";
import { open } from "@budget-buddy/db/database";
import { loadKey, checkCode, verifyKey } from "@budget-buddy/db/secrets";

async function main() {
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
  const warning = bindWarning(settings.bindAddress);
  if (warning) console.warn(warning);
  // Listening only once the data is ready makes the health check wait for it.
  checkFolders(paths);
  const app = await createServer(settings);
  const server = serve({ fetch: app.fetch, hostname, port });
  server.once("error", (error: NodeJS.ErrnoException) => {
    console.error(listenError(error, hostname, port));
    process.exitCode = 1;
    void app.close();
  });
  for (const signal of ["SIGTERM", "SIGINT"]) {
    process.once(signal, () => {
      server.close();
      void app.close();
      if ("closeAllConnections" in server)
        setTimeout(() => server.closeAllConnections(), 1000).unref();
    });
  }
}
try {
  await main();
} catch (error) {
  console.error(
    error instanceof Error ? error.message : "Unable to start Budget Buddy.",
  );
  process.exitCode = 1;
}

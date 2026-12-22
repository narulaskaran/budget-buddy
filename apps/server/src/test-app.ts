import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { start } from "@budget-buddy/db/storage";
import { createApp, type AppDeps } from "./app.ts";

export function withApp(
  overrides: Partial<AppDeps> & { seed?: (db: AppDeps["db"]) => void } = {},
) {
  const { seed, ...rest } = overrides;
  const dir = mkdtempSync(join(tmpdir(), "buddy-api-"));
  const store = start({
    file: join(dir, "example.db"),
    backups: join(dir, "backups"),
  });
  seed?.(store.db);
  mkdirSync(join(dir, "web"), { recursive: true });
  const logs: string[] = [];
  const app = createApp({
    db: store.db,
    today: () => "2026-03-10",
    allowedHosts: ["budget.test"],
    version: "0.0.0",
    dataMode: "mock",
    plaidKeysSet: false,
    secretKeySet: false,
    webRoot: join(dir, "web"),
    log: (line) => logs.push(line),
    ...rest,
  });
  return {
    app,
    db: store.db,
    logs,
    dir,
    close() {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export function headers(extra: Record<string, string> = {}) {
  return { host: "localhost", ...extra };
}

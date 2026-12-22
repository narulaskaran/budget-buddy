import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach } from "vitest";
import { start } from "@budget-buddy/db/storage";
import { makeTempDir } from "../../../tools/temp-run.ts";
import { createApp, type AppDeps } from "./app.ts";
import { backupService } from "./backups.ts";

const pendingClose: (() => void)[] = [];
afterEach(() => {
  while (pendingClose.length) pendingClose.pop()!();
});

let template: { db: Buffer; key: Buffer } | undefined;

function getTemplate() {
  if (template) return template;
  const dir = makeTempDir("buddy-api-tpl-");
  try {
    const file = join(dir, "example.db");
    const store = start({ file, backups: join(dir, "backups") });
    store.close();
    template = {
      db: readFileSync(file),
      key: readFileSync(join(dir, "secret.key")),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return template;
}

export function withApp(
  overrides: Partial<AppDeps> & { seed?: (db: AppDeps["db"]) => void } = {},
) {
  const { seed, ...rest } = overrides;
  const dir = makeTempDir("buddy-api-");
  const file = join(dir, "example.db");
  const tpl = getTemplate();
  writeFileSync(file, tpl.db);
  writeFileSync(join(dir, "secret.key"), tpl.key, { mode: 0o600 });
  const store = start({
    file,
    backups: join(dir, "backups"),
  });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    try {
      store.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  pendingClose.push(close);
  seed?.(store.db);
  mkdirSync(join(dir, "web"), { recursive: true });
  const logs: string[] = [];
  const app = createApp({
    db: store.db,
    backups: backupService(store),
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
    key: store.key,
    logs,
    dir,
    close,
  };
}

export function headers(extra: Record<string, string> = {}) {
  return { host: "localhost", ...extra };
}

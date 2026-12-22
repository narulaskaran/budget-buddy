// A fresh demo server for one test. The household is generated once per date
// (and per version of the code that generates it), then copied.
import { once } from "node:events";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createApp, serve } from "../../apps/server/src/app.ts";
import { buildDemo, demoPaths, openDemo } from "../../apps/server/src/demo.ts";
import { open, type Db } from "../../packages/db/src/database.ts";
import { start } from "../../packages/db/src/storage.ts";
import { noPlaid } from "./linking.ts";

export interface DemoOptions {
  /** What the server calls today. */
  date?: string;
  /** `empty` is a new install: starter categories and nothing else. */
  state?: "normal" | "empty";
  /** Puts more into the database before the server starts. */
  seed?: (db: Db) => void;
}

export interface DemoServer {
  url: string;
  close: () => void;
}

export const DEMO_DATE = "2026-03-18";

const root = resolve(import.meta.dirname, "../..");
const inputs = [
  "apps/server/src",
  "packages/connectors/src",
  "packages/db/src",
  "packages/db/migrations",
  "packages/domain/src",
];
let code: string | undefined;

function codeHash() {
  if (code) return code;
  const hash = createHash("sha256");
  for (const input of inputs)
    for (const name of readdirSync(join(root, input), {
      recursive: true,
      encoding: "utf8",
    }).sort())
      if (/\.(ts|sql)$/.test(name))
        hash.update(name).update(readFileSync(join(root, input, name)));
  return (code = hash.digest("hex").slice(0, 16));
}

const built = new Map<string, Promise<string>>();

async function build(date: string) {
  const cache = join(tmpdir(), "buddy-demo-cache");
  mkdirSync(cache, { recursive: true });
  const dir = join(cache, `${date}-${codeHash()}`);
  if (existsSync(dir)) return dir;
  // Workers wait here for whichever got in first. The OS frees it on a crash.
  const lock = open(dir + ".lock");
  try {
    lock.pragma("busy_timeout=60000");
    lock.exec("BEGIN IMMEDIATE");
    if (!existsSync(dir)) {
      await buildDemo(dir + ".new", date);
      renameSync(dir + ".new", dir);
    }
    return dir;
  } finally {
    lock.close();
  }
}

export async function demoServer({
  date = DEMO_DATE,
  state = "normal",
  seed,
}: DemoOptions = {}): Promise<DemoServer> {
  const dir = mkdtempSync(join(tmpdir(), "buddy-demo-"));
  const today = () => date;
  let opened;
  if (state === "empty") {
    opened = { store: start(demoPaths(dir)), sync: undefined };
  } else {
    let source = built.get(date);
    if (!source) built.set(date, (source = build(date)));
    cpSync(await source, dir, { recursive: true });
    opened = await openDemo(dir, today, () => {});
  }
  const { store, sync } = opened;
  seed?.(store.db);
  const app = createApp({
    db: store.db,
    today,
    allowedHosts: [],
    version: "0.0.0",
    dataMode: state === "empty" ? "mock" : "demo",
    plaidKeysSet: false,
    secretKeySet: false,
    webRoot: join(root, "apps/web/dist"),
    log: () => {},
    sync,
    linking: state === "empty" ? noPlaid(store) : undefined,
  });
  const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw Error("Missing TCP address");
  return {
    url: `http://127.0.0.1:${address.port}`,
    close() {
      if ("closeAllConnections" in server) server.closeAllConnections();
      server.close();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

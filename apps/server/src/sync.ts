// One sync at a time per connection. A second caller joins the run already
// going. A killed process leaves no lock behind: the lock is in memory.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import {
  BankError,
  type AccessToken,
  type Connector,
} from "@budget-buddy/connectors";
import type { Db } from "@budget-buddy/db/database";
import {
  applySync,
  CursorMoved,
  readCursor,
  recordSyncFailure,
  type SyncBatch,
} from "@budget-buddy/db/sync";
import { afterSync } from "./after-sync.ts";
import { collectBatch } from "./sync-collect.ts";
import { redactSecrets } from "./log.ts";

const CURSOR_RETRIES = 3;
const PLAIN_FAILURE = "Sync failed.";

export const STALE_MS = 6 * 60 * 60 * 1000;
/** Guess: poll this often while history is still importing. */
export const IMPORT_MS = 30_000;
const BACKOFF_MS = [60_000, 120_000, 240_000, 480_000, 960_000, STALE_MS];

export interface BankHandle {
  connector: Connector;
  token: AccessToken;
}

export interface SyncService {
  sync(connectionId?: string): Promise<SyncReport[]>;
  start(): void;
  stop(): Promise<void>;
  register(connectionId: string, bank: BankHandle): void;
  /** Forgets the bank. Resolves when a sync already running has ended. */
  unregister(connectionId: string): Promise<void>;
  waitForWrite(): Promise<void>;
}

export interface SyncReport {
  connectionId: string;
  ok: boolean;
  cursor?: string;
  error?: string;
}

export function createSync(options: {
  db: Db;
  file: string;
  today: () => string;
  now?: () => number;
  worker?: boolean;
  secrets?: readonly string[];
  log?: (line: string) => void;
}): SyncService {
  const banks = new Map<string, BankHandle>();
  const running = new Map<string, Promise<SyncReport>>();
  const failures = new Map<string, number>();
  const nextAt = new Map<string, number>();
  const now = options.now ?? Date.now;
  const secrets = options.secrets ?? [];
  const log = options.log ?? ((line: string) => console.log(line));
  let timer: ReturnType<typeof setInterval> | undefined;
  let stopped = false;
  let abort = new AbortController();
  let writing: Promise<void> | null = null;
  let releaseWrite: (() => void) | undefined;
  const workers = new Set<Worker>();

  // One write at a time: SQLite allows no second writer, so others queue here.
  async function beginWrite() {
    while (writing) await writing;
    if (stopped) throw new Error("The server is stopping");
    writing = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
  }
  function endWrite() {
    releaseWrite?.();
    releaseWrite = undefined;
    writing = null;
  }

  async function runOne(
    connectionId: string,
    attempt = 0,
  ): Promise<SyncReport> {
    const bank = banks.get(connectionId);
    if (!bank)
      return {
        connectionId,
        ok: false,
        error: "This connection has no bank session.",
      };
    const start = readCursor(options.db, connectionId);
    try {
      const batch = await collectBatch(
        bank.connector,
        bank.token,
        connectionId,
        start.cursor,
        options.today(),
        abort.signal,
      );
      const result = await writeBatch(options, batch, {
        beginWrite,
        endWrite,
        workers,
      });
      afterSync(options.db, options.today());
      failures.delete(connectionId);
      nextAt.delete(connectionId);
      return { connectionId, ok: true, cursor: result.cursor };
    } catch (error) {
      if (error instanceof CursorMoved) {
        if (attempt + 1 < CURSOR_RETRIES)
          return runOne(connectionId, attempt + 1);
        return {
          connectionId,
          ok: false,
          error: error.message,
        };
      }
      // Interrupted by us, not by the bank. The next start syncs again.
      if (stopped) return { connectionId, ok: false, error: PLAIN_FAILURE };
      const detail =
        error instanceof Error ? (error.stack ?? error.message) : String(error);
      log(
        JSON.stringify({
          error: "sync",
          detail: redactSecrets(detail, secrets),
        }),
      );
      const reason =
        error instanceof BankError
          ? redactSecrets(error.message, secrets)
          : PLAIN_FAILURE;
      try {
        recordSyncFailure(options.db, connectionId, reason);
      } catch {
        // A failure to record must not stop the server.
      }
      const n = (failures.get(connectionId) ?? 0) + 1;
      failures.set(connectionId, n);
      const wait =
        error instanceof BankError && error.retryAfterMs
          ? error.retryAfterMs
          : BACKOFF_MS[Math.min(n - 1, BACKOFF_MS.length - 1)]!;
      nextAt.set(connectionId, now() + wait);
      return { connectionId, ok: false, error: reason };
    }
  }

  function syncOne(connectionId: string) {
    const existing = running.get(connectionId);
    if (existing) return existing;
    const job = runOne(connectionId).finally(() => {
      running.delete(connectionId);
    });
    running.set(connectionId, job);
    return job;
  }

  async function sync(connectionId?: string) {
    const ids = connectionId
      ? [connectionId]
      : (options.db
          .prepare(
            "SELECT id FROM connections WHERE deleted_at IS NULL AND connection_state NOT IN ('disconnected','removed','unresolved')",
          )
          .pluck()
          .all() as string[]);
    const reports: SyncReport[] = [];
    for (const id of ids) reports.push(await syncOne(id));
    return reports;
  }

  function due(connectionId: string) {
    const wait = nextAt.get(connectionId);
    if (wait !== undefined && now() < wait) return false;
    const state = readCursor(options.db, connectionId);
    if (!state.historyComplete) {
      if (!state.lastSyncAt) return true;
      return now() - Date.parse(state.lastSyncAt) >= IMPORT_MS;
    }
    if (!state.lastSyncAt) return true;
    return now() - Date.parse(state.lastSyncAt) >= STALE_MS;
  }

  async function tick() {
    if (stopped) return;
    const ids = options.db
      .prepare(
        "SELECT id FROM connections WHERE deleted_at IS NULL AND connection_state NOT IN ('disconnected','removed','unresolved')",
      )
      .pluck()
      .all() as string[];
    for (const id of ids) {
      if (!due(id) || !banks.has(id)) continue;
      try {
        await syncOne(id);
      } catch {
        // Failures are recorded on the connection; the server keeps running.
      }
    }
  }

  return {
    register(connectionId, bank) {
      banks.set(connectionId, bank);
      // A repaired bank should not wait out the old backoff.
      failures.delete(connectionId);
      nextAt.delete(connectionId);
    },
    async unregister(connectionId) {
      banks.delete(connectionId);
      await running.get(connectionId)?.catch(() => {});
    },
    sync,
    start() {
      stopped = false;
      abort = new AbortController();
      void tick();
      timer = setInterval(() => void tick(), IMPORT_MS);
      timer.unref?.();
    },
    async stop() {
      stopped = true;
      abort.abort();
      if (timer) clearInterval(timer);
      timer = undefined;
      for (const worker of workers) await worker.terminate();
      workers.clear();
      await Promise.allSettled(running.values());
      endWrite();
    },
    async waitForWrite() {
      while (writing) await writing;
    },
  };
}

async function writeBatchFile(path: string, batch: SyncBatch) {
  const { pages, ...rest } = batch;
  const parts = [`{"pages":[`];
  for (const [i, page] of pages.entries()) {
    parts.push((i ? "," : "") + JSON.stringify(page));
    if (i % 4 === 3) await new Promise((resolve) => setImmediate(resolve));
  }
  parts.push(`],"connectionId":${JSON.stringify(rest.connectionId)}`);
  parts.push(`,"startCursor":${JSON.stringify(rest.startCursor)}`);
  parts.push(`,"accounts":${JSON.stringify(rest.accounts)}`);
  parts.push(`,"securities":${JSON.stringify(rest.securities)}`);
  parts.push(`,"holdings":${JSON.stringify(rest.holdings)}`);
  parts.push(`,"investments":${JSON.stringify(rest.investments)}`);
  parts.push(`,"status":${JSON.stringify(rest.status)}`);
  parts.push(`,"today":${JSON.stringify(rest.today)}}`);
  writeFileSync(path, parts.join(""));
}

async function writeBatch(
  options: { db: Db; file: string; worker?: boolean },
  batch: SyncBatch,
  hooks: {
    beginWrite: () => Promise<void>;
    endWrite: () => void;
    workers: Set<Worker>;
  },
) {
  if (options.worker === false) return applySync(options.db, batch);
  const dir = mkdtempSync(join(tmpdir(), "buddy-sync-batch-"));
  const batchFile = join(dir, "batch.json");
  try {
    await writeBatchFile(batchFile, batch);
    await hooks.beginWrite();
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  try {
    return await new Promise<{ cursor: string; historyComplete: boolean }>(
      (resolve, reject) => {
        const worker = new Worker(
          new URL("./sync-worker.ts", import.meta.url),
          {
            workerData: { file: options.file, batchFile },
          },
        );
        hooks.workers.add(worker);
        const cleanup = () => {
          hooks.workers.delete(worker);
          rmSync(dir, { recursive: true, force: true });
        };
        let settled = false;
        const finish = (fn: () => void) => {
          if (settled) return;
          settled = true;
          cleanup();
          fn();
        };
        worker.once(
          "message",
          (message: {
            ok: boolean;
            result?: { cursor: string; historyComplete: boolean };
            code?: string;
            name?: string;
            message?: string;
          }) => {
            finish(() => {
              if (message.ok && message.result) resolve(message.result);
              else if (message.code === "CursorMoved")
                reject(new CursorMoved());
              else {
                const error = new Error(message.message ?? "Sync write failed");
                error.name = message.name ?? "Error";
                reject(error);
              }
            });
          },
        );
        worker.once("error", (error) => finish(() => reject(error)));
        worker.once("exit", () => {
          finish(() => reject(new Error("Sync worker stopped")));
        });
      },
    );
  } finally {
    hooks.endWrite();
  }
}

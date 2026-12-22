import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { FactoryError } from "./gitutil.ts";

// SQLite drops an exclusive transaction when the holder exits, including SIGKILL.
export function acquireLock(
  factoryDir: string,
  name: string,
  busyMs = 120_000,
): () => void {
  mkdirSync(factoryDir, { recursive: true });
  const db = new DatabaseSync(path.join(factoryDir, `${name}.lock.db`));
  db.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.floor(busyMs))}`);
  try {
    db.exec("BEGIN EXCLUSIVE");
  } catch (err) {
    db.close();
    const detail = err instanceof Error ? err.message : String(err);
    throw new FactoryError(`${name} lock held by another process: ${detail}`);
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    try {
      db.exec("ROLLBACK");
    } catch {
      // Closing the connection still drops the lock.
    }
    db.close();
  };
}

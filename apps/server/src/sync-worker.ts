// Writes a collected sync on its own connection so a large import does not
// stall the request thread. Readers continue in WAL mode; writers wait.
import { readFileSync } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import { open } from "@budget-buddy/db/database";
import { applySync, CursorMoved, type SyncBatch } from "@budget-buddy/db/sync";

const { file, batchFile } = workerData as { file: string; batchFile: string };
const batch = JSON.parse(readFileSync(batchFile, "utf8")) as SyncBatch;
// A rule run over a long history can hold the database for several seconds.
const db = open(file, false, true, 60_000);
try {
  const result = applySync(db, batch);
  parentPort?.postMessage({ ok: true, result });
} catch (error) {
  parentPort?.postMessage({
    ok: false,
    code: error instanceof CursorMoved ? "CursorMoved" : "Error",
    name: error instanceof Error ? error.name : "Error",
    message: error instanceof Error ? error.message : String(error),
  });
} finally {
  db.close();
}

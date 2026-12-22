// Copies and checks the database away from the request thread. It reads through
// its own connection, so in WAL mode writers, the bank sync included, carry on
// while it runs.
import { parentPort, workerData } from "node:worker_threads";
import { describeFailure } from "./backups.ts";
import { open } from "./database.ts";
import { backup, type Paths } from "./storage.ts";

const { paths, now } = workerData as { paths: Paths; now: number };
try {
  const db = open(paths.file, true);
  try {
    parentPort?.postMessage({ file: backup(db, paths, new Date(now)) });
  } finally {
    db.close();
  }
} catch (error) {
  parentPort?.postMessage({
    message: error instanceof Error ? error.message : String(error),
    why: describeFailure(error),
  });
}

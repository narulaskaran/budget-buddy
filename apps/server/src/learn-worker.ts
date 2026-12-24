// Trains and files on its own connection, so that requests are not held up.
import { workerData } from "node:worker_threads";
import { open } from "@budget-buddy/db/database";
import { learn } from "@budget-buddy/db/learn";

const db = open((workerData as { file: string }).file, false, true, 60_000);
try {
  learn(db);
} finally {
  db.close();
}

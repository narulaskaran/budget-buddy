// Writes an export piece by piece, each when asked for, from one unchanging
// view of the database.
import { parentPort, workerData } from "node:worker_threads";
import { open } from "./database.ts";
import {
  everythingJson,
  transactionsCsv,
  type ExportMessage,
  type ExportRequest,
} from "./exports.ts";

const request = workerData as ExportRequest;
const db = open(request.file, true);
db.exec("BEGIN");
const pieces =
  request.kind === "csv"
    ? transactionsCsv(db, request.filter)
    : everythingJson(db, request.exportedAt);

parentPort!.on("message", () => {
  const { done, value } = pieces.next();
  const message: ExportMessage = done ? { done } : { text: value };
  if (done) db.close();
  parentPort!.postMessage(message);
});

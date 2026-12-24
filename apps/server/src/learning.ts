// Learns again soon after anything changes: a sync, a category, an undo. It
// looks at the database's own clock, so nothing has to tell it.
import { Worker } from "node:worker_threads";
import type { Db } from "@budget-buddy/db/database";
import {
  readLearning,
  setLearning,
  shouldLearn,
  type Learning,
} from "@budget-buddy/db/learn";

const LOOK_MS = 15_000;

export interface LearningService {
  read(): Learning;
  set(on: boolean): Learning;
  /** Learns now if there is news. Resolves when that has ended. */
  check(): Promise<void>;
  start(): void;
  stop(): Promise<void>;
}

export function createLearning(options: {
  db: Db;
  waitForWrite?: () => Promise<void>;
  log?: (line: string) => void;
}): LearningService {
  const { db } = options;
  const log = options.log ?? ((line: string) => console.error(line));
  let timer: ReturnType<typeof setInterval> | undefined;
  let running: Promise<void> | undefined;
  let worker: Worker | undefined;
  let stopped = false;

  async function round() {
    await options.waitForWrite?.();
    if (stopped || !shouldLearn(db)) return;
    await new Promise<void>((resolve, reject) => {
      worker = new Worker(new URL("./learn-worker.ts", import.meta.url), {
        workerData: { file: db.name },
      });
      worker.once("error", reject);
      worker.once("exit", () => resolve());
    });
  }

  function check() {
    running ??= round()
      .catch((error: unknown) =>
        log(
          JSON.stringify({
            error: "learning",
            detail: error instanceof Error ? error.message : String(error),
          }),
        ),
      )
      .finally(() => {
        running = undefined;
        worker = undefined;
      });
    return running;
  }

  return {
    read: () => readLearning(db),
    set(on) {
      setLearning(db, on);
      void check();
      return readLearning(db);
    },
    check,
    start() {
      void check();
      timer = setInterval(() => void check(), LOOK_MS);
      timer.unref?.();
    },
    async stop() {
      stopped = true;
      clearInterval(timer);
      // Its one write is a single transaction, so ending it loses nothing.
      await worker?.terminate();
      await running;
    },
  };
}

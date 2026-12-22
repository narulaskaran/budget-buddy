// Connections as they stand before anyone has set up Plaid.
import { createLinking } from "../../apps/server/src/linking.ts";
import { createSync } from "../../apps/server/src/sync.ts";
import type { start } from "../../packages/db/src/storage.ts";

export function noPlaid({ db, key }: ReturnType<typeof start>) {
  const today = () => "2026-03-10";
  const log = () => {};
  return createLinking({
    db,
    key,
    sync: createSync({ db, file: db.name, today, worker: false, log }),
    afterLink: () => {},
    today,
    log,
  });
}

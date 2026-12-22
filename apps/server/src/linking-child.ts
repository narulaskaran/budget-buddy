// A server process that links one bank and is killed at a chosen step.
import { join } from "node:path";
import { plaidBank } from "@budget-buddy/connectors";
import {
  confirmProduction,
  productionLock,
} from "@budget-buddy/db/connections";
import { start } from "@budget-buddy/db/storage";
import { createLinking } from "./linking.ts";
import { createSync } from "./sync.ts";

const [dir, plaidUrl, killAt, publicToken] = process.argv.slice(2) as string[];
const die = (step: string) => {
  if (step === killAt) process.kill(process.pid, "SIGKILL");
};

const store = start({
  file: join(dir!, "example.db"),
  backups: join(dir!, "backups"),
});
confirmProduction(store.db);
const today = () => "2026-03-10";
const sync = createSync({
  db: store.db,
  file: store.db.name,
  today,
  worker: false,
  log: () => {},
});
const linking = createLinking({
  db: store.db,
  key: store.key,
  plaid: {
    environment: "production",
    connector: plaidBank({
      environment: "production",
      clientId: "client",
      secret: "secret",
      lock: productionLock(store.db, store.key),
      today,
      log: () => {},
      fetch: (url, init) =>
        fetch(plaidUrl + new URL(String(url)).pathname, init),
    }),
  },
  sync,
  afterLink: () => die("backup"),
  today,
  log: () => {},
  onStep: die,
});
const { sessionId } = await linking.createSession("bank");
die("session");
await linking.complete(sessionId, {
  publicToken: publicToken!,
  institutionId: "ins_109508",
  institutionName: "First Platypus Bank",
  accounts: [{ name: "Plaid Checking", mask: "0000" }],
});
await linking.idle();
await sync.stop();
store.close();

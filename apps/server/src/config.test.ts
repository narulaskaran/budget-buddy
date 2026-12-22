import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { createServer as createNetServer, type AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, test } from "vitest";
import { makeTempDir } from "../../../tools/temp-run.ts";
import { config, daily } from "./config.ts";

test("invalid startup configuration fails with the field name", () => {
  for (const [name, value] of Object.entries({
    PORT: "0",
    TZ: "invalid",
    BIND_ADDRESS: "::",
    ALLOWED_HOSTS: "*.",
    PLAID_ENV: "live",
    PLAID_CLIENT_ID: "fake",
    SECRET_KEY: "fake",
    APP_ORIGIN: "https://budget.test/path",
    LISTEN_HOST: "localhost",
    DATA_MODE: "real",
  }))
    expect(() => config({ [name]: value })).toThrow(
      // One sentence that starts with the setting or names it.
      new RegExp(`^[^\\n]*${name}[^\\n]*\\.$`),
    );
  const keys = { PLAID_CLIENT_ID: "fake", PLAID_SECRET: "fake" };
  expect(() => config(keys)).toThrow("PLAID_ENV must be sandbox or production");
  expect(() => config({ ...keys, PLAID_ENV: "mock" })).toThrow("PLAID_ENV");
  expect(config({ ...keys, PLAID_ENV: "sandbox" }).plaidKeysSet).toBe(true);
  expect(() => config({ ALLOWED_HOSTS: "127.0.0.1" })).toThrow("ALLOWED_HOSTS");
  expect(() =>
    config({ APP_ORIGIN: "https://budget.test", ALLOWED_HOSTS: "" }),
  ).toThrow("APP_ORIGIN");
  expect(
    config({
      APP_ORIGIN: "https://budget.test",
      ALLOWED_HOSTS: "budget.test",
    }).appOrigin,
  ).toBe("https://budget.test");
  expect(config({}).port).toBe(8420);
});
test("an empty setting is the same as none", () => {
  const names = readFileSync(
    new URL("../../../.env.example", import.meta.url),
    "utf8",
  ).match(/^\w+(?==)/gm)!;
  expect(names.length).toBeGreaterThan(8);
  const blank = Object.fromEntries(names.map((name) => [name, " "]));
  expect(config(blank)).toEqual(config({}));
});
test("a start that can't work says why in one sentence and ends", async () => {
  const dir = makeTempDir("buddy-start-");
  const shut = join(dir, "shut");
  mkdirSync(shut, { mode: 0o500 });
  const busy = createNetServer().listen(0, "127.0.0.1");
  await once(busy, "listening");
  const { port } = busy.address() as AddressInfo;
  const start = (env: NodeJS.ProcessEnv) => {
    const { status, stderr } = spawnSync(
      process.execPath,
      [join(import.meta.dirname, "index.ts")],
      {
        encoding: "utf8",
        timeout: 20_000,
        env: {
          PATH: process.env.PATH,
          DATA_DIR: join(dir, "data"),
          BACKUP_DIR: join(dir, "backups"),
          PORT: String(port),
          ...env,
        },
      },
    );
    // The web build may be missing here, which is not what is being tested.
    const said = stderr
      .split("\n")
      .filter((line) => line && !line.startsWith("serveStatic"));
    expect(said).toHaveLength(1);
    return { status, said: said[0] };
  };
  try {
    expect(start({ TZ: "Mars" })).toEqual({
      status: 1,
      said: "TZ must be a time zone such as UTC.",
    });
    for (const name of ["DATA_DIR", "BACKUP_DIR"]) {
      const { status, said } = start({ [name]: join(shut, "x") });
      expect(status).toBe(1);
      expect(said).toMatch(new RegExp(`^${name} .*writable for user`));
    }
    const { status, said } = start({});
    expect(status).toBe(1);
    expect(said).toMatch(new RegExp(`^PORT ${port} is in use`));
  } finally {
    busy.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);
test("backup on start and on each new local day", async () => {
  let count = 0;
  const save = daily(() => count++);
  for (const hour of [0, 1, 23, 24, 25]) await save(new Date(2026, 0, 1, hour));
  expect(count).toBe(2);
});
test("failed daily backup retries the same day", async () => {
  let attempts = 0;
  const run = daily(() => {
    if (++attempts === 1) throw Error("disk full");
  });
  await run();
  await run();
  await run();
  expect(attempts).toBe(2);
});

import { test, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join, dirname } from "node:path";
import {
  readFileSync,
  readdirSync,
  existsSync,
  unlinkSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { start, restore, backup, migrations } from "../src/storage.ts";
import { credentials, checkCode, parseKey } from "../src/secrets.ts";
import { open } from "../src/database.ts";
import { paths, setup, seed } from "./helpers.ts";
import { search } from "../src/search.ts";

test("key and token lifecycle, row binding, tampering and MCP hashing", () => {
  const { db, key } = setup();
  expect(checkCode(key)).toMatch(/^[0-9a-f]{8}$/);
  expect(() => parseKey("bad")).toThrow("SECRET_KEY");
  const vault = credentials(db, key);
  const add = db
    .prepare("INSERT INTO connections(environment) VALUES('mock') RETURNING id")
    .pluck();
  const a = add.get() as string,
    b = add.get() as string;
  const session = db
    .prepare(
      "INSERT INTO link_sessions(product,link_state,expires_at) VALUES('transactions','open','later') RETURNING id",
    )
    .pluck()
    .get() as string;
  vault.intent(session, "fake-public");
  expect(vault.publicToken(session)).toBe("fake-public");
  expect(
    db.prepare("SELECT ciphertext FROM exchange_intents").pluck().get(),
  ).not.toContain("fake-public");
  vault.commit(a, "fake-access", session);
  expect(vault.publicToken(session)).toBeNull();
  const stored = () =>
    db
      .prepare("SELECT ciphertext FROM access_tokens WHERE connection_id=?")
      .pluck()
      .get(a);
  const first = stored();
  vault.commit(a, "fake-access");
  expect(stored()).not.toBe(first);
  expect(stored()).not.toContain("fake-access");
  db.prepare("UPDATE access_tokens SET connection_id=?").run(b);
  expect(() => vault.accessToken(b)).toThrow();
  db.prepare(
    "UPDATE access_tokens SET connection_id=?,ciphertext=ciphertext||'fake'",
  ).run(a);
  db.exec("UPDATE access_tokens SET ciphertext='AAAA'||substr(ciphertext,5)");
  expect(() => vault.accessToken(a)).toThrow();
  const token = vault.issue("read", "example");
  expect(db.prepare("SELECT hash FROM mcp_tokens").pluck().get()).toBe(
    createHash("sha256").update(token).digest("hex"),
  );
  expect(vault.authenticate("wrong")).toBeUndefined();
  expect(vault.authenticate(token)).toMatchObject({ scope: "read" });
  expect(
    db.prepare("SELECT last_used FROM mcp_tokens").pluck().get(),
  ).toBeTruthy();
  expect(() => db.exec("UPDATE mcp_tokens SET scope='all'")).toThrow();
});
test("backup, restore, missing key, wrong key, locked server and corruption", () => {
  const p = paths(),
    s = start(p);
  const keyFile = join(dirname(p.file), "secret.key");
  expect(statSync(keyFile).mode & 0o777).toBe(0o600);
  const secret = s.key.toString("base64");
  const id = seed(s.db)();
  const file = s.afterBankLinked();
  expect(readFileSync(file).includes(s.key)).toBe(false);
  expect(readFileSync(file).includes(secret)).toBe(false);
  expect(() => restore(p, file)).toThrow("in use");
  s.db.exec("UPDATE transactions SET notes='later'");
  s.close();
  const original = readFileSync(p.file);
  const wrong = { ...p, secret: Buffer.alloc(32).toString("base64") };
  expect(() => start(wrong)).toThrow("Wrong encryption key");
  expect(() => restore(wrong, file)).toThrow("Wrong encryption key");
  const corrupt = file + ".bad";
  writeFileSync(corrupt, "bad");
  expect(() => restore(p, corrupt)).toThrow();
  expect(readFileSync(p.file).equals(original)).toBe(true);
  const aside = restore(p, file)!;
  expect(readFileSync(aside).equals(original)).toBe(true);
  unlinkSync(keyFile);
  expect(() => start(p)).toThrow("Missing encryption key");
  expect(existsSync(keyFile)).toBe(false);
  unlinkSync(p.file);
  restore({ ...p, secret }, file);
  const restored = start({ ...p, secret });
  try {
    expect(search(restored.db, "cafe")).toEqual([id]);
  } finally {
    restored.close();
  }
});
test("retention has seven days and four weekly copies, no partial files", () => {
  const p = paths(),
    s = start(p);
  try {
    let last = "";
    for (let i = 0; i < 40; i++)
      last = backup(s.db, p, new Date(Date.UTC(2030, 0, 1 + i)));
    const files = readdirSync(dirname(last));
    expect(files).toHaveLength(11);
    expect(files.every((f) => f.endsWith(".db"))).toBe(true);
    expect(existsSync(last)).toBe(true);
  } finally {
    s.close();
  }
});
test("broken migration and SIGKILL preserve original bytes, newer schema refused", () => {
  const p = paths(),
    s = start(p);
  seed(s.db)();
  s.close();
  const bytes = readFileSync(p.file);
  const steps = migrations();
  expect(() =>
    start(p, [...steps, { name: "broken", sql: "DROP TABLE tags; nonsense;" }]),
  ).toThrow("Migration broken failed");
  expect(readFileSync(p.file).equals(bytes)).toBe(true);
  expect(() => start(p, steps.slice(0, 1))).toThrow("newer");
  const child = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
 import {start,migrations} from './src/storage.ts'
 start(${JSON.stringify(p)},[...migrations(),{name:'interrupt',sql:"CREATE TABLE interrupted AS SELECT randomblob(1000000); WITH RECURSIVE tally(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM tally) SELECT sum(n) FROM tally;"}])
 `,
    ],
    {
      cwd: join(import.meta.dirname, ".."),
      timeout: 750,
      killSignal: "SIGKILL",
    },
  );
  expect(child.signal).toBe("SIGKILL");
  expect(existsSync(p.file + ".stage-wal")).toBe(true);
  expect(readFileSync(p.file).equals(bytes)).toBe(true);
  const again = start(p);
  try {
    expect(search(again.db, "store")).toHaveLength(1);
  } finally {
    again.close();
  }
});
test("restore preserves uncheckpointed WAL in the aside and drops it from the restored database", () => {
  const p = paths(),
    s = start(p),
    file = s.backup();
  s.close();
  const child = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
 import {start} from './src/storage.ts'
 const {db}=start(${JSON.stringify(p)})
 db.exec("INSERT INTO accounts(kind) VALUES('cash')")
 process.kill(process.pid,'SIGKILL')
 `,
    ],
    { cwd: join(import.meta.dirname, "..") },
  );
  expect(child.signal).toBe("SIGKILL");
  expect(statSync(p.file + "-wal").size).toBeGreaterThan(0);
  const aside = restore(p, file)!;
  for (const [path, n] of [
    [aside, 1],
    [p.file, 0],
  ] as const) {
    const db = open(path);
    try {
      expect(db.prepare("SELECT count(*) FROM accounts").pluck().get()).toBe(n);
    } finally {
      db.close();
    }
  }
});

test("upgrade backfills search and sequence and keeps a pre-upgrade backup", () => {
  const p = paths(),
    first = start(p, migrations().slice(0, 1));
  const id = seed(first.db)();
  first.close();
  const upgraded = start(p);
  try {
    expect(search(upgraded.db, "café")).toEqual([id]);
    expect(
      upgraded.db.prepare("SELECT sync_seq FROM transactions").pluck().get(),
    ).toBeGreaterThan(0);
    const folder = join(p.backups, "example.db");
    const before = open(join(folder, readdirSync(folder)[0]), true);
    try {
      expect(before.pragma("user_version", { simple: true })).toBe(1);
      expect(before.prepare("SELECT id FROM transactions").pluck().get()).toBe(
        id,
      );
    } finally {
      before.close();
    }
  } finally {
    upgraded.close();
  }
});
test("restore can replace a damaged file and saves its original bytes", () => {
  const p = paths(),
    s = start(p),
    file = s.backup();
  s.close();
  writeFileSync(p.file, "damaged");
  const aside = restore(p, file)!;
  expect(readFileSync(aside, "utf8")).toBe("damaged");
  start(p).close();
});
test("failed backup leaves the newest published file alone", () => {
  const p = paths(),
    s = start(p);
  try {
    const file = s.backup();
    const bytes = readFileSync(file);
    s.db.exec("BEGIN IMMEDIATE");
    expect(() => s.backup()).toThrow();
    s.db.exec("ROLLBACK");
    expect(readFileSync(file).equals(bytes)).toBe(true);
    expect(readdirSync(dirname(file)).every((f) => f.endsWith(".db"))).toBe(
      true,
    );
  } finally {
    s.close();
  }
});

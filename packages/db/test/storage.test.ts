import { matchesCode, digest } from "../src/secrets.ts";
import { vi } from "vitest";
import { mkdirSync, linkSync } from "node:fs";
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
  chmodSync,
  truncateSync,
} from "node:fs";
import { start, restore, backup, migrations } from "../src/storage.ts";
import { credentials, checkCode, parseKey } from "../src/secrets.ts";
import { open } from "../src/database.ts";
import { paths, setup, seed } from "./helpers.ts";
import { search } from "../src/search.ts";

test("key and token lifecycle, row binding, tampering and MCP hashing", async () => {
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
  expect(
    db.prepare("SELECT created_at FROM mcp_tokens").pluck().get(),
  ).toBeTruthy();
  expect(() => db.exec("UPDATE mcp_tokens SET id='bad'")).toThrow();
  expect(() => db.exec("UPDATE mcp_tokens SET scope='all'")).toThrow();
});
test("backup, restore, missing key, wrong key, locked server and corruption", async () => {
  const p = paths(),
    s = start(p);
  const keyFile = join(dirname(p.file), "secret.key");
  expect(statSync(keyFile).mode & 0o777).toBe(0o600);
  const secret = s.key.toString("base64");
  const id = seed(s.db)();
  const file = await s.backup();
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
    expect(search(restored.db, "cafe").ids).toEqual([id]);
  } finally {
    restored.close();
  }
});
test("retention has seven days and four weekly copies, no partial files", async () => {
  const p = paths(),
    s = start(p);
  try {
    let last = "";
    for (let i = 0; i < 40; i++)
      last = backup(s.db, p, new Date(2030, 0, 1 + i, 12));
    const files = readdirSync(dirname(last)).filter(
      (f) => !f.startsWith("pre-migration-"),
    );
    expect(files).toHaveLength(11);
    expect(
      files.map((f) =>
        new Date(f.slice(0, 13) + ":00Z").toLocaleDateString("en-CA"),
      ),
    ).toEqual([
      "2030-01-13",
      "2030-01-20",
      "2030-01-27",
      "2030-02-02",
      "2030-02-03",
      "2030-02-04",
      "2030-02-05",
      "2030-02-06",
      "2030-02-07",
      "2030-02-08",
      "2030-02-09",
    ]);
    expect(files.every((f) => f.endsWith(".db"))).toBe(true);
    expect(existsSync(last)).toBe(true);
  } finally {
    s.close();
  }
});
test("broken migration and SIGKILL preserve original bytes, newer schema refused", async () => {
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
 import { once } from 'node:events';
 import { Worker } from 'node:worker_threads';
 import { start, migrations } from './src/storage.ts';
 const p = ${JSON.stringify(p)};
 const parentPid = ${process.pid};
 const watchdog = new Worker(\`
   import { existsSync, statSync } from 'node:fs';
   const wal = \${JSON.stringify(p.file + '.stage-wal')};
   const parentPid = \${parentPid};
   const deadline = Date.now() + 5000;
   setInterval(() => {
     let parentDead = false;
     try { process.kill(parentPid, 0); } catch (e) { parentDead = e && e.code === 'ESRCH'; }
     const staged = existsSync(wal) && statSync(wal).size > 0;
     if (staged || parentDead || Date.now() >= deadline) process.kill(process.pid, 'SIGKILL');
   }, 10);
 \`, { eval: true });
 await once(watchdog, 'online');
 start(p, [...migrations(), { name: 'interrupt', sql: "PRAGMA cache_size=1; CREATE TABLE interrupted AS SELECT randomblob(1000000); WITH RECURSIVE tally(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM tally WHERE n < 50000000) SELECT sum(n) FROM tally;" }]);
 `,
    ],
    {
      cwd: join(import.meta.dirname, ".."),
      timeout: 15_000,
      killSignal: "SIGKILL",
    },
  );
  expect(child.signal).toBe("SIGKILL");
  expect(existsSync(p.file + ".stage-wal")).toBe(true);
  expect(readFileSync(p.file).equals(bytes)).toBe(true);
  const again = start(p);
  try {
    expect(search(again.db, "store").ids).toHaveLength(1);
  } finally {
    again.close();
  }
});
test("restore preserves uncheckpointed WAL in the aside and drops it from the restored database", async () => {
  const p = paths(),
    s = start(p),
    file = await s.backup();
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
    {
      cwd: join(import.meta.dirname, ".."),
      timeout: 15_000,
      killSignal: "SIGKILL",
    },
  );
  expect(child.signal).toBe("SIGKILL");
  expect(statSync(p.file + "-wal").size).toBeGreaterThan(0);
  const original = p.file + ".inode";
  linkSync(p.file, original);
  const aside = restore(p, file)!;
  for (const [path, n] of [
    [original, 1],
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

test("upgrade backfills search and sequence and keeps a pre-upgrade backup", async () => {
  const p = paths(),
    first = start(p, migrations().slice(0, 1));
  const id = seed(first.db)();
  first.close();
  const upgraded = start(p);
  try {
    expect(search(upgraded.db, "café").ids).toEqual([id]);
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
test("restore can replace a damaged file and saves its original bytes", async () => {
  const p = paths(),
    s = start(p),
    file = await s.backup();
  s.close();
  writeFileSync(p.file, "damaged");
  const aside = restore(p, file)!;
  expect(readFileSync(aside, "utf8")).toBe("damaged");
  start(p).close();
});
test("failed backup leaves the newest published file alone", async () => {
  const p = paths(),
    s = start(p);
  try {
    const file = await s.backup();
    const bytes = readFileSync(file);
    chmodSync(dirname(file), 0o500);
    try {
      await expect(s.backup()).rejects.toThrow();
    } finally {
      chmodSync(dirname(file), 0o700);
    }
    expect(readFileSync(file).equals(bytes)).toBe(true);
    expect(readdirSync(dirname(file)).every((f) => f.endsWith(".db"))).toBe(
      true,
    );
  } finally {
    s.close();
  }
});
test("failed pre-migration backup aborts before schema changes", async () => {
  const p = paths(),
    s = start(p);
  s.close();
  const original = readFileSync(p.file);
  const blocked = p.backups + "-blocked";
  writeFileSync(blocked, "file");
  expect(() =>
    start({ ...p, backups: blocked }, [
      ...migrations(),
      { name: "valid", sql: "CREATE TABLE added(id INTEGER)" },
    ]),
  ).toThrow(blocked);
  expect(readFileSync(p.file).equals(original)).toBe(true);
});

test("restart skips today, stale temp files are removed and upgrades have their own retention", async () => {
  const p = paths(),
    s = start(p);
  const file = (await s.daily())!;
  s.close();
  const next = start(p);
  try {
    expect(await next.daily()).toBeUndefined();
    const dir = dirname(file);
    writeFileSync(join(dir, "stale.tmp"), "unfinished");
    for (let i = 1; i <= 5; i++)
      backup(next.db, p, new Date(Date.UTC(2030, 0, i)), true);
    for (let i = 0; i < 3; i++)
      backup(next.db, p, new Date(2030, 0, 6, 12 + i));
    const files = readdirSync(dir);
    expect(
      files
        .filter((f) => f.startsWith("pre-migration-"))
        .map((f) => f.slice(14, 24)),
    ).toEqual(["2030-01-03", "2030-01-04", "2030-01-05"]);
    expect(
      files
        .filter((f) => !f.startsWith("pre-migration-") && f.startsWith("2030"))
        .map((f) => f.slice(0, 13)),
    ).toEqual(
      [12, 14].map((hour) =>
        new Date(2030, 0, 6, hour).toISOString().slice(0, 13),
      ),
    );
    expect(files).not.toContain("stale.tmp");
  } finally {
    next.close();
  }
});
test("missing live file requires deliberate recovery and restore never generates a key", async () => {
  const p = paths(),
    s = start(p),
    file = await s.backup();
  s.close();
  const key = join(dirname(p.file), "secret.key");
  unlinkSync(p.file);
  unlinkSync(key);
  expect(() => start(p)).toThrow("restore");
  expect(() => restore(p, file)).toThrow("Missing encryption key");
  expect(existsSync(key)).toBe(false);
  start(p, undefined, true).close();
  expect(() => start(p, undefined, true)).toThrow("already exists");
});
test("restore rejects newer schema and CHECK corruption, backup verifies integrity too", async () => {
  const p = paths(),
    s = start(p);
  seed(s.db)();
  s.db.exec(
    "CREATE TABLE probe(n INTEGER CHECK(n=1));INSERT INTO probe VALUES(1)",
  );
  const file = await s.backup();
  s.db.exec(
    "PRAGMA ignore_check_constraints=ON; UPDATE probe SET n=2; PRAGMA ignore_check_constraints=OFF",
  );
  await expect(s.backup()).rejects.toThrow("integrity");
  s.close();
  const db = open(file);
  db.pragma("user_version=999");
  db.close();
  expect(() => restore(p, file)).toThrow("newer");
  const bad = open(file);
  bad.exec(
    "PRAGMA user_version=2; PRAGMA ignore_check_constraints=ON; UPDATE probe SET n=2",
  );
  bad.close();
  expect(() => restore(p, file)).toThrow("integrity");
});
test("damaged live database and WAL are kept aside, restore rotates epoch", async () => {
  const p = paths(),
    s = start(p),
    file = await s.backup();
  const epoch = s.db.prepare("SELECT epoch FROM settings").pluck().get();
  s.close();
  writeFileSync(p.file, "damaged");
  writeFileSync(p.file + "-wal", "bad wal");
  writeFileSync(p.file + "-shm", "bad shm");
  const aside = restore(p, file)!;
  expect(readFileSync(aside + "-wal", "utf8")).toBe("bad wal");
  for (const suffix of ["-wal", "-shm", "-journal"])
    expect(existsSync(p.file + suffix)).toBe(false);
  const next = start(p);
  try {
    expect(
      next.db.prepare("SELECT epoch FROM settings").pluck().get(),
    ).not.toBe(epoch);
  } finally {
    next.close();
  }
});
test("confirmation is independent of the database digest, environment wins with warning", async () => {
  const p = paths(),
    s = start(p);
  const code = checkCode(s.key);
  expect(matchesCode(s.key, code)).toBe(true);
  expect(matchesCode(s.key, "wrong")).toBe(false);
  expect(digest(s.key)).not.toContain(code);
  expect(readFileSync(await s.backup()).includes(code)).toBe(false);
  const secret = s.key.toString("base64");
  s.close();
  writeFileSync(join(dirname(p.file), "secret.key"), "different");
  const warn = vi.spyOn(console, "warn");
  try {
    start({ ...p, secret }).close();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("SECRET_KEY"));
  } finally {
    warn.mockRestore();
  }
});
test("data path errors include the path and actionable cause", async () => {
  const p = paths();
  writeFileSync(p.file, "block");
  expect(() => start({ ...p, file: join(p.file, "data.db") })).toThrow(
    /data.db.*permissions/,
  );
});
test("wipe with orphaned sidecars cannot replay the old WAL", async () => {
  const p = paths(),
    s = start(p),
    file = await s.backup();
  s.close();
  unlinkSync(p.file);
  for (const suffix of ["-wal", "-shm", "-journal"])
    writeFileSync(p.file + suffix, "stale");
  restore(p, file);
  for (const suffix of ["-wal", "-shm", "-journal"])
    expect(existsSync(p.file + suffix)).toBe(false);
});

test("five pending steps keep one original and fresh starts preserve all three upgrades", async () => {
  const p = paths(),
    s = start(p);
  const id = seed(s.db)();
  s.close();
  const base = migrations();
  const steps = Array.from({ length: 5 }, (_, i) => ({
    name: "step" + i,
    sql: "UPDATE transactions SET merchant='changed'",
  }));
  start(p, [...base, ...steps]).close();
  const dir = join(p.backups, "example.db");
  const copies = () =>
    readdirSync(dir).filter(
      (f) => f.startsWith("pre-migration-") && f.endsWith(".db"),
    );
  expect(copies()).toHaveLength(1);
  const original = open(join(dir, copies()[0]), true);
  try {
    expect(original.pragma("user_version", { simple: true })).toBe(base.length);
    expect(
      original.prepare("SELECT id,merchant FROM transactions").get(),
    ).toEqual({ id, merchant: "Café" });
  } finally {
    original.close();
  }
  for (let n = 1; n <= 2; n++)
    start(p, [...base, ...steps, ...steps.slice(0, n)]).close();
  const before = copies();
  expect(before).toHaveLength(3);
  unlinkSync(p.file);
  start(p, undefined, true).close();
  expect(copies()).toEqual(before);
});
test("killed initial migration leaves no backup blocking retry", async () => {
  const p = paths();
  const child = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
 import {start,migrations} from "./src/storage.ts"
 start(${JSON.stringify(p)},[...migrations(),{name:"kill",get sql(){process.kill(process.pid,"SIGKILL");return ""}}])
 `,
    ],
    {
      cwd: join(import.meta.dirname, ".."),
      timeout: 15_000,
      killSignal: "SIGKILL",
    },
  );
  expect(child.signal).toBe("SIGKILL");
  expect(existsSync(p.file)).toBe(false);
  start(p).close();
});
test("today's damaged backup is replaced", async () => {
  const p = paths(),
    s = start(p);
  try {
    const file = (await s.daily())!;
    truncateSync(file, 0);
    expect(await s.daily()).toBeTruthy();
    expect(await s.daily()).toBeUndefined();
  } finally {
    s.close();
  }
});
test("incoming copy or orphan WAL stops startup before key generation", async () => {
  for (const suffix of ["incoming", "wal"]) {
    const p = paths();
    mkdirSync(p.backups);
    const file =
      suffix === "wal" ? p.file + "-wal" : join(p.backups, "incoming.db");
    writeFileSync(file, "saved");
    expect(() => start(p)).toThrow(/restore/i);
    expect(readFileSync(file, "utf8")).toBe("saved");
    expect(existsSync(join(dirname(p.file), "secret.key"))).toBe(false);
  }
});
test("retention uses local days across UTC midnight", async () => {
  const p = paths();
  const child = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
 import {start,backup} from "./src/storage.ts"
 const p=${JSON.stringify(p)},s=start(p)
 for(const time of ["2030-01-01T23:00Z","2030-01-02T01:00Z","2030-01-02T08:00Z","2030-01-05T08:00Z"])backup(s.db,p,new Date(time))
 s.close()
 `,
    ],
    {
      cwd: join(import.meta.dirname, ".."),
      env: { ...process.env, TZ: "America/New_York" },
      timeout: 15_000,
      killSignal: "SIGKILL",
    },
  );
  expect(child.status).toBe(0);
  expect(
    readdirSync(join(p.backups, "example.db")).map((f) => f.slice(0, 13)),
  ).toEqual(["2030-01-02T01", "2030-01-02T08", "2030-01-05T08"]);
});
test("a clock rollback never deletes the just-published backup", async () => {
  const p = paths(),
    s = start(p);
  try {
    for (let i = 0; i < 40; i++)
      backup(s.db, p, new Date(Date.UTC(2030, 0, i)));
    const newest = backup(s.db, p, new Date("2020-01-01"));
    expect(existsSync(newest)).toBe(true);
  } finally {
    s.close();
  }
});
test("integrity after migration and foreign keys on restore", async () => {
  const p = paths(),
    s = start(p),
    copy = await s.backup();
  s.close();
  const original = readFileSync(p.file);
  expect(() =>
    start(p, [
      ...migrations(),
      {
        name: "bad-check",
        sql: "PRAGMA ignore_check_constraints=ON;UPDATE settings SET budgeting_off=4;PRAGMA ignore_check_constraints=OFF;",
      },
    ]),
  ).toThrow("integrity");
  const db = open(copy);
  db.exec(
    "PRAGMA foreign_keys=OFF; INSERT INTO categories(name,group_id) VALUES('mock','missing')",
  );
  db.close();
  expect(() => restore(p, copy)).toThrow("integrity");
  expect(readFileSync(p.file).equals(original)).toBe(true);
});

test("a restore never lowers the slot count", async () => {
  const where = paths();
  const first = start(where);
  const link = (name: string) =>
    first.db
      .prepare(
        "INSERT INTO connection_slots(connection_id,created_at) VALUES((SELECT id FROM connections WHERE name=?),'2026-01-01')",
      )
      .run(name);
  const add = (name: string) => {
    first.db
      .prepare(
        "INSERT INTO connections(environment,name) VALUES('production',?)",
      )
      .run(name);
    link(name);
  };
  add("Old");
  const copy = await first.backup();
  add("New");
  first.close();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const read = () => {
    const store = start(where);
    const rows = store.db
      .prepare(
        "SELECT c.name, c.connection_state state, c.error FROM connection_slots s JOIN connections c ON c.id=s.connection_id ORDER BY c.name",
      )
      .all() as { name: string; state: string; error: string | null }[];
    store.close();
    return rows;
  };
  restore(where, copy);
  restore(where, copy);
  expect(read()).toMatchObject([
    { name: "New", state: "unresolved" },
    { name: "Old", state: "active", error: null },
  ]);
  expect(read()[0]!.error).toContain("From before the restore");
  expect(warn).not.toHaveBeenCalled();
  for (const suffix of ["", "-wal", "-shm"])
    if (existsSync(where.file + suffix)) unlinkSync(where.file + suffix);
  restore(where, copy);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining("Plaid"));
  expect(read()).toHaveLength(1);
  warn.mockRestore();
});

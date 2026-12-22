import { expect, test } from "vitest";
import {
  chmodSync,
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  describeFailure,
  overview,
  retention,
  type Copy,
  type Kept,
} from "../src/backups.ts";
import { backup, restore, start } from "../src/storage.ts";
import { paths, seed } from "./helpers.ts";
import { open } from "../src/database.ts";

// Local noon, so the test reads the same in any TZ.
const noon = (day: number, hour = 12) => new Date(2030, 0, day, hour);
function patch(file: string, at: number, text: string) {
  const bytes = readFileSync(file);
  bytes.write(text, at, "latin1");
  writeFileSync(file, bytes);
}
const date = (at: Date) => at.toLocaleDateString("en-CA").slice(5);

/** One copy a day (or more) on the days the server was on. */
function run(on: number[], extra: Partial<Copy> & { every?: number[] } = {}) {
  let copies: Copy[] = [];
  let kept = new Map<string, Kept>();
  for (const day of on)
    for (const hour of extra.every ?? [12]) {
      const at = noon(day, hour);
      copies.push({
        name: `${day}-${hour}`,
        at,
        upgrade: false,
        damaged: false,
      });
      const result = retention(copies, at);
      kept = result.keep;
      copies = copies.filter((copy) => !result.remove.includes(copy.name));
    }
  return {
    copies,
    kept,
    days: (reason: Kept) =>
      copies
        .filter((copy) => kept.get(copy.name) === reason)
        .map((copy) => date(copy.at))
        .sort(),
  };
}
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

// Day 1 is Tuesday 2030-01-01; a week here runs Monday to Sunday.
test.each([
  {
    when: "the first week",
    on: range(1, 5),
    daily: ["01-01", "01-02", "01-03", "01-04", "01-05"],
    weekly: [],
  },
  {
    when: "six weeks without a gap",
    on: range(1, 42),
    daily: range(36, 42),
    weekly: [20, 27, 34, 35],
  },
  {
    when: "the server off for three weeks",
    on: [...range(1, 10), 32],
    daily: [...range(5, 10), 32],
    // 01-04 (Fri) is what's left of the week before.
    weekly: [4],
  },
  {
    when: "on only every third day",
    on: range(0, 20).map((i) => 1 + i * 3),
    daily: [43, 46, 49, 52, 55, 58, 61],
    weekly: [19, 25, 34, 40],
  },
  {
    when: "off for a year",
    on: [...range(1, 20), 400],
    daily: [...range(15, 20), 400],
    weekly: [6, 13, 14],
  },
])("retention over a moving clock: $when", async ({ on, daily, weekly }) => {
  const result = run(on);
  const want = (days: (number | string)[]) =>
    days.map((d) => (typeof d === "string" ? d : date(noon(d)))).sort();
  expect(result.days("daily")).toEqual(want(daily));
  expect(result.days("weekly")).toEqual(want(weekly));
  expect(result.copies).toHaveLength(daily.length + weekly.length);
});

test("several a day keep the newest, and the first of the last two days", async () => {
  const result = run(range(1, 3), { every: [8, 13, 19] });
  expect(result.copies.map((copy) => copy.name)).toEqual([
    "1-19",
    "2-8",
    "2-19",
    "3-8",
    "3-19",
  ]);
});

const copy = (name: string, day: number, more: Partial<Copy> = {}): Copy => ({
  name,
  at: noon(day),
  upgrade: false,
  damaged: false,
  ...more,
});
const kept = (copies: Copy[], day: number) =>
  [...retention(copies, noon(day, 13)).keep.keys()].sort();

test("upgrade copies never push out daily ones, and keep three of their own", async () => {
  const daily = range(1, 7).map((d) => copy("d" + d, d));
  const upgrades = range(1, 5).map((d) =>
    copy("u" + d, d, { upgrade: true, at: noon(d, 14) }),
  );
  expect(kept([...daily, ...upgrades], 7)).toEqual(
    [...daily.map((c) => c.name), "u3", "u4", "u5"].sort(),
  );
});

test("damaged copies take no place, and go after a week", async () => {
  const copies = [
    copy("good", 1),
    copy("old-damaged", 2, { damaged: true }),
    copy("new-damaged", 20, { damaged: true }),
  ];
  expect(kept(copies, 20)).toEqual(["good", "new-damaged"]);
  // The newest good one stays however many damaged ones follow it.
  const same = [
    copy("good", 3, { at: noon(3, 9) }),
    copy("bad", 3, { damaged: true, at: noon(3, 11) }),
  ];
  expect(kept(same, 3)).toEqual(["bad", "good"]);
  expect(retention([], noon(1)).remove).toEqual([]);
});

test("the newest good copy is never removed, whatever surrounds it", async () => {
  // Every mix of pool, damage and age for three copies beside a full shelf.
  const shelf = range(1, 40).map((d) => copy("s" + d, d));
  const kinds = [{}, { upgrade: true }, { damaged: true }];
  const days = [1, 20, 40, 41, 60];
  for (const a of kinds)
    for (const b of kinds)
      for (const day of days)
        for (const other of days) {
          const copies = [...shelf, copy("a", day, a), copy("b", other, b)];
          const newest = copies
            .filter((c) => !c.damaged)
            .sort((x, y) => y.at.getTime() - x.at.getTime())[0];
          expect(retention(copies, noon(41)).remove).not.toContain(newest.name);
        }
});

test.each([
  ["overwritten at the start", (file: string) => patch(file, 0, "nonsense")],
  [
    "cut mid-page",
    (file: string) => truncateSync(file, statSync(file).size - 100),
  ],
  ["cut to less than a header", (file: string) => truncateSync(file, 40)],
  ["given an impossible page size", (file: string) => patch(file, 16, "\0\0")],
])("a copy %s is marked damaged", async (_, harm) => {
  const s = start(paths());
  try {
    const file = await s.backup(noon(1));
    expect(s.backups(noon(1)).items[0].damaged).toBe(false);
    harm(file);
    expect(s.backups(noon(1)).items[0].damaged).toBe(true);
  } finally {
    s.close();
  }
});

test("other files in the backup folder are left alone", async () => {
  const s = start(paths());
  try {
    const folder = dirname(await s.backup(noon(1)));
    const others = ["notes.db", "2030-99-99T99-99-99-999Z-aa.db"];
    for (const name of others) writeFileSync(join(folder, name), "keep");
    await s.backup(noon(30));
    expect(readdirSync(folder)).toEqual(expect.arrayContaining(others));
    expect(s.backups(noon(30)).items).toHaveLength(2);
  } finally {
    s.close();
  }
});

test("copies dated in the future take no one's place", async () => {
  const future = range(100, 110).map((d) => copy("f" + d, d));
  const past = range(1, 7).map((d) => copy("d" + d, d));
  const result = retention([...future, ...past], noon(7, 13));
  expect(result.remove).toEqual([]);
  expect(result.keep.get("d1")).toBe("daily");
});

test("the server catches up after being off, once a day", async () => {
  const p = paths();
  let store = start(p);
  expect(await store.daily(noon(1))).toBeTruthy();
  expect(await store.daily(noon(1, 20))).toBeUndefined();
  store.close();
  store = start(p);
  try {
    expect(await store.daily(noon(9, 3))).toBeTruthy();
    const list = store.backups(noon(9, 4));
    expect(list.items.map((item) => date(new Date(item.at)))).toEqual([
      "01-09",
      "01-01",
    ]);
    expect(list.warning).toBeNull();
    expect(list.items[0].sizeBytes).toBe(
      statSync(join(list.folder, list.items[0].name)).size,
    );
    expect(store.backups(noon(11, 4)).warning).toBe("old");
    expect(store.backups(noon(10, 4)).warning).toBeNull();
  } finally {
    store.close();
  }
});

const listing = (folder: string) =>
  readdirSync(folder)
    .sort()
    .map(
      (name) =>
        `${name} ${readFileSync(join(folder, name)).toString("base64")}`,
    );

test("a read-only folder gives a clear message and harms nothing", async () => {
  const p = paths(),
    s = start(p);
  try {
    seed(s.db)();
    const folder = dirname(await s.backup(noon(1)));
    expect(s.backups(noon(1, 13)).warning).toBeNull();
    const before = listing(folder);
    chmodSync(folder, 0o500);
    try {
      await expect(s.backup(noon(2))).rejects.toThrow(folder);
      const list = s.backups(noon(2, 13));
      expect(list.warning).toBe("failed");
      expect(list.lastAttempt?.message).toMatch(/can't be written/);
      expect(list.lastAttempt?.message).not.toContain("/");
      expect(listing(folder)).toEqual(before);
    } finally {
      chmodSync(folder, 0o700);
    }
    expect(s.db.pragma("integrity_check", { simple: true })).toBe("ok");
    s.db.exec("UPDATE transactions SET notes='still writable'");
  } finally {
    s.close();
  }
});

test("a failure is remembered across a restart until a copy succeeds", async () => {
  const p = paths();
  let store = start(p);
  const folder = dirname(await store.backup(noon(1)));
  chmodSync(folder, 0o500);
  try {
    await expect(store.backup(noon(2))).rejects.toThrow();
  } finally {
    chmodSync(folder, 0o700);
  }
  store.close();
  store = start(p);
  try {
    expect(store.backups(noon(2, 13)).warning).toBe("failed");
    // A copy made by the command line, which records nothing, answers it too.
    backup(store.db, p, noon(2, 14));
    expect(store.backups(noon(2, 15)).warning).toBeNull();
    await store.backup(noon(2, 16));
    expect(store.backups(noon(2, 17)).lastAttempt?.ok).toBe(true);
    writeFileSync(join(dirname(p.file), "backup-status.json"), "{nonsense");
  } finally {
    store.close();
  }
  const again = start(p);
  try {
    expect(again.backups(noon(2, 17)).lastAttempt).toBeNull();
  } finally {
    again.close();
  }
});

test.each([
  ["SQLITE_FULL", "database or disk is full", /disk is full/i],
  ["ENOSPC", "write failed", /disk is full/i],
  ["EDQUOT", "quota", /disk is full/i],
  ["EROFS", "read only", /can't be written/],
  ["SQLITE_CORRUPT", "malformed", /integrity/],
  ["", "Database integrity check failed", /integrity/],
  ["SQLITE_BUSY", "database is locked", /busy/],
  ["SQLITE_IOERR_WRITE", "disk I/O error", /disk reported/],
  ["", "something else /secret/path", /couldn't be written/],
])("failure %s %s is explained without paths", async (code, text, want) => {
  const cause = Object.assign(Error(text), code ? { code } : {});
  const message = describeFailure(Error("/data/x — " + text, { cause }));
  expect(message).toMatch(want);
  expect(message).not.toContain("/");
});

test("a full disk leaves the database and earlier copies as they were", async () => {
  const p = paths(),
    s = start(p);
  try {
    seed(s.db)();
    const folder = dirname(await s.backup(noon(1)));
    const before = listing(folder);
    const real = s.db.prepare.bind(s.db);
    s.db.prepare = ((sql: string) => {
      if (!sql.startsWith("VACUUM")) return real(sql);
      return {
        run(temp: string) {
          writeFileSync(temp, "half a copy");
          throw Object.assign(Error("database or disk is full"), {
            code: "SQLITE_FULL",
          });
        },
      };
    }) as typeof s.db.prepare;
    expect(() => backup(s.db, p, noon(20))).toThrow(/free disk space/);
    s.db.prepare = real;
    expect(listing(folder)).toEqual(before);
    expect(s.db.pragma("integrity_check", { simple: true })).toBe("ok");
  } finally {
    s.close();
  }
});

test("damaged copies are marked, never restored, and never the latest", async () => {
  const p = paths(),
    s = start(p);
  const good = await s.backup(noon(1));
  const cut = await s.backup(noon(2));
  const empty = await s.backup(noon(3));
  const junk = await s.backup(noon(4));
  truncateSync(cut, statSync(cut).size - 4096);
  truncateSync(empty, 0);
  writeFileSync(junk, "x".repeat(8192));
  const list = s.backups(noon(4, 13));
  expect(list.items.map((item) => item.damaged)).toEqual([
    true,
    true,
    true,
    false,
  ]);
  expect(list.items.find((item) => !item.damaged)?.name).toBe(
    good.split("/").pop(),
  );
  // The next backup keeps the good copy and the recent damaged ones.
  await s.backup(noon(5));
  expect(existsSync(good)).toBe(true);
  expect(existsSync(junk)).toBe(true);
  s.close();
  const live = readFileSync(p.file);
  for (const file of [cut, junk])
    expect(() => restore(p, file)).toThrow(
      /damaged and was not restored. Your database is unchanged/,
    );
  expect(readFileSync(p.file).equals(live)).toBe(true);
});

test("a folder that isn't there or can't be read does not break the list", async () => {
  const p = paths();
  expect(overview(join(p.backups, "none"), null, noon(1)).warning).toBe(
    "missing",
  );
  writeFileSync(p.backups, "a file, not a folder");
  const list = overview(join(p.backups, "x"), null, noon(1));
  expect(list.warning).toBe("failed");
  expect(list.items).toEqual([]);
});

test("copying leaves the request thread free and lets writes through", async () => {
  const s = start(paths());
  try {
    const add = seed(s.db);
    s.db.exec("CREATE TABLE padding(bytes)");
    const pad = s.db.prepare("INSERT INTO padding VALUES(randomblob(1000000))");
    for (let i = 0; i < 40; i++) pad.run();
    let done = false;
    const copying = s.backup().finally(() => (done = true));
    let turns = 0;
    // A writer in the middle of its transaction, as a bank sync would be.
    const other = open(s.db.name);
    other.exec("BEGIN IMMEDIATE; INSERT INTO padding VALUES(1)");
    while (!done) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (++turns === 3) {
        other.exec("COMMIT");
        other.close();
      } else if (turns > 3) add();
    }
    // A copy made on this thread would have allowed no turns at all.
    expect(turns).toBeGreaterThan(3);
    const file = await copying;
    expect(s.backups().lastAttempt?.ok).toBe(true);
    const copy = open(file, true);
    try {
      expect(copy.pragma("integrity_check", { simple: true })).toBe("ok");
    } finally {
      copy.close();
    }
  } finally {
    s.close();
  }
});

test("a copy is a plain file that opens from a read-only folder", async () => {
  const s = start(paths());
  try {
    const file = await s.backup();
    // Bytes 18 and 19 of the header are 2 for a database in WAL mode.
    expect([...readFileSync(file).subarray(18, 20)]).toEqual([1, 1]);
    chmodSync(dirname(file), 0o500);
    try {
      const copy = open(file, true);
      expect(copy.prepare("SELECT count(*) FROM settings").pluck().get()).toBe(
        1,
      );
      copy.close();
      expect(readdirSync(dirname(file))).toHaveLength(1);
    } finally {
      chmodSync(dirname(file), 0o700);
    }
  } finally {
    s.close();
  }
});

test("copies asked for together run one after another", async () => {
  const s = start(paths());
  try {
    const [first, today, second] = await Promise.all([
      s.backup(noon(1, 8)),
      s.daily(noon(1, 9)),
      s.backup(noon(1, 10)),
    ]);
    expect(today).toBeUndefined();
    expect(existsSync(first) && existsSync(second)).toBe(true);
    await s.idle();
  } finally {
    s.close();
  }
});

test("restoring an emptied copy says it is damaged", async () => {
  const p = paths(),
    s = start(p);
  const file = await s.backup();
  s.close();
  const live = readFileSync(p.file);
  truncateSync(file, 0);
  expect(() => restore(p, file)).toThrow(/damaged and was not restored/);
  expect(readFileSync(p.file).equals(live)).toBe(true);
});

test("copies and their folder are for the app's own user only", async () => {
  const s = start(paths());
  try {
    const file = await s.backup();
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(dirname(file)).mode & 0o777).toBe(0o700);
  } finally {
    s.close();
  }
});

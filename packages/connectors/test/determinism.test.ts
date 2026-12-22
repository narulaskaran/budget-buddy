import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { dump } from "./dump.ts";

const run = promisify(execFile);
const script = join(import.meta.dirname, "dump.ts");

async function inZone(zone: string, today: string) {
  const { stdout } = await run(process.execPath, [script, today, "11"], {
    env: { ...process.env, TZ: zone },
    maxBuffer: 1 << 20,
  });
  return JSON.parse(stdout) as {
    offset: number;
    hash: string;
    dates: string[];
  };
}

const zones = ["UTC", "America/New_York", "Pacific/Kiritimati", "Asia/Kolkata"];

describe("the same seed and today give the same bytes", () => {
  it.each([
    // A US clock change, a leap day, both sides of a year end.
    ["2026-03-08", ["2026-03-08", "2025-11-02"]],
    ["2028-02-29", ["2028-02-29"]],
    ["2026-12-31", ["2026-12-31"]],
    ["2027-01-01", ["2027-01-01", "2026-12-31"]],
  ])("in every time zone, today %s", async (today, expected) => {
    const results = await Promise.all(zones.map((z) => inZone(z, today)));
    // The zones really differ.
    expect(new Set(results.map((r) => r.offset)).size).toBe(zones.length);
    expect(new Set(results.map((r) => r.hash)).size).toBe(1);
    for (const date of expected) expect(results[0]!.dates).toContain(date);
  });

  it("whatever the clock says, and differently for another seed", async () => {
    const first = await dump("2026-12-22", 11);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("1999-05-05T05:05:05Z"));
    const second = await dump("2026-12-22", 11);
    vi.useRealTimers();
    expect(second).toBe(first);
    expect(await dump("2026-12-22", 12)).not.toBe(first);
  });
});

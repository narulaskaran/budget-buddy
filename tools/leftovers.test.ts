import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  assertNoLeftovers,
  createRunDir,
  diskTmpRoot,
  findTaggedProcesses,
  isPidAlive,
  makeTempDir,
  newRunTag,
  sweepStaleRuns,
} from "./temp-run.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VITEST = path.join(REPO, "node_modules", ".bin", "vitest");
const temps: string[] = [];

after(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

function sandboxRoot(prefix: string): string {
  const dir = makeTempDir(prefix);
  temps.push(dir);
  return dir;
}

describe("temp-run and leftover checks", () => {
  test("diskTmpRoot avoids /tmp even when TMPDIR=/tmp", () => {
    const prevRoot = process.env.BUDGET_BUDDY_TMP_ROOT;
    const prevTmp = process.env.TMPDIR;
    try {
      delete process.env.BUDGET_BUDDY_TMP_ROOT;
      process.env.TMPDIR = "/tmp";
      const resolved = diskTmpRoot();
      assert.equal(resolved === "/tmp" || resolved.startsWith("/tmp/"), false);
      assert.match(resolved, /\.cache\/budget-buddy-tmp$/);
    } finally {
      if (prevRoot === undefined) delete process.env.BUDGET_BUDDY_TMP_ROOT;
      else process.env.BUDGET_BUDDY_TMP_ROOT = prevRoot;
      if (prevTmp === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = prevTmp;
    }
  });

  test("sweepStaleRuns deletes dead-owner run folders and preserves live ones", () => {
    const root = sandboxRoot("sweep-root-");
    // Dead PID (99999999 is far above Linux PID max unless configured absurdly high; verify first).
    const deadPid = 4194303;
    assert.equal(isPidAlive(deadPid), false);
    const deadDir = path.join(root, `run-${deadPid}-vitest-deadbeef`);
    mkdirSync(deadDir, { recursive: true });
    writeFileSync(
      path.join(deadDir, ".owner"),
      JSON.stringify({ pid: deadPid, startTime: "1" }),
    );
    writeFileSync(path.join(deadDir, "leftover.db"), "x");

    const liveRun = createRunDir("live", root);
    try {
      assert.equal(existsSync(deadDir), false, "dead run should be swept");
      assert.equal(
        existsSync(liveRun.dir),
        true,
        "live run should remain intact",
      );
      assert.deepEqual(sweepStaleRuns(root), []);
      assert.equal(existsSync(liveRun.dir), true);
    } finally {
      liveRun.remove();
    }
  });

  test("assertNoLeftovers fails and cleans up when a folder is left behind", () => {
    const root = sandboxRoot("leak-dir-root-");
    const run = createRunDir("check", root);
    const tag = newRunTag("check");
    mkdirSync(path.join(run.dir, "buddy-forgotten"), { recursive: true });

    assert.throws(
      () => assertNoLeftovers(run, tag),
      /left 1 temporary folder\(s\) behind: buddy-forgotten/,
    );
    assert.equal(
      existsSync(run.dir),
      false,
      "run folder should still be cleaned up after reporting failure",
    );
  });

  test("assertNoLeftovers fails and kills stray detached processes", async () => {
    const root = sandboxRoot("leak-proc-root-");
    const run = createRunDir("check", root);
    const tag = newRunTag("check");
    const stray = spawn("sleep", ["30"], {
      detached: true,
      stdio: "ignore",
      env: { ...process.env, BB_RUN_TAG: tag },
    });
    stray.unref();
    assert.ok(stray.pid);

    // Wait briefly until /proc reflects the spawned child.
    const start = Date.now();
    while (findTaggedProcesses(tag).length === 0 && Date.now() - start < 2000) {
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.equal(findTaggedProcesses(tag).length, 1);

    assert.throws(
      () => assertNoLeftovers(run, tag),
      /left 1 process\(es\) running:/,
    );

    const waitKill = Date.now();
    while (isPidAlive(stray.pid) && Date.now() - waitKill < 2000) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(
      isPidAlive(stray.pid),
      false,
      "stray process must be killed by leftover check",
    );
    assert.equal(existsSync(run.dir), false);
  });

  test("real vitest run of storage.test.ts leaves zero processes and zero folders behind", () => {
    const root = sandboxRoot("vitest-clean-root-");
    const tag = newRunTag("vitest-verify");
    const res = spawnSync(VITEST, ["run", "packages/db/test/storage.test.ts"], {
      cwd: REPO,
      encoding: "utf8",
      env: {
        ...process.env,
        BUDGET_BUDDY_TMP_ROOT: root,
        BB_RUN_TAG: tag,
      },
      timeout: 60_000,
    });
    assert.equal(res.status, 0, res.stderr || res.stdout);
    assert.deepEqual(
      findTaggedProcesses(tag),
      [],
      "storage.test.ts left tagged processes behind",
    );
    assert.deepEqual(
      readdirSync(root),
      [],
      "storage.test.ts left temp folders behind",
    );
  });

  test("vitest run cleans up its temp folder and processes on SIGINT", async () => {
    const root = sandboxRoot("vitest-sigint-root-");
    const tag = newRunTag("vitest-sigint");
    const child = spawn(VITEST, ["run", "packages/db/test/storage.test.ts"], {
      cwd: REPO,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        BUDGET_BUDDY_TMP_ROOT: root,
        BB_RUN_TAG: tag,
      },
    });
    const waitStart = Date.now();
    while (readdirSync(root).length === 0 && Date.now() - waitStart < 10_000) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.ok(
      readdirSync(root).length >= 1,
      "expected vitest run folder to be created",
    );
    assert.ok(child.pid);
    process.kill(child.pid, "SIGINT");
    await new Promise<void>((resolve) => child.on("close", () => resolve()));

    const settle = Date.now();
    while (findTaggedProcesses(tag).length > 0 && Date.now() - settle < 3000) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.deepEqual(
      findTaggedProcesses(tag),
      [],
      "vitest left tagged processes behind after SIGINT",
    );
    assert.deepEqual(
      readdirSync(root),
      [],
      "vitest left temp folders behind after SIGINT",
    );
  });
});

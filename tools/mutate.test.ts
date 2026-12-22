import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { applyMutation, findMutations, parseDiffLines } from "./mutate.ts";
import { isPidAlive, makeTempDir } from "./temp-run.ts";

const MUTATE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "mutate.ts",
);
const NODE = process.execPath;
const temps: string[] = [];

after(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = makeTempDir(prefix);
  temps.push(dir);
  return dir;
}

function git(cwd: string, args: string[]): string {
  const res = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (res.status !== 0) {
    throw new Error(
      `git ${args.join(" ")} failed: ${res.stderr || res.stdout}`,
    );
  }
  return res.stdout;
}

function makeMutateRepo(): string {
  const repo = tempDir("mutate-repo-");
  git(repo, ["init", "-b", "main"]);
  git(repo, ["config", "user.name", "Mutate Test"]);
  git(repo, ["config", "user.email", "mutate@example.com"]);
  git(repo, ["config", "commit.gpgsign", "false"]);
  mkdirSync(path.join(repo, "tools", "factory"), { recursive: true });
  writeFileSync(
    path.join(repo, "tools", "factory", "gates.json"),
    `${JSON.stringify({
      gates: [":"],
      providers: { xai: ["grok"] },
      mutation: {
        include: ["src"],
        exclude: ["**/fixtures/**"],
        timeoutSec: 30,
      },
    })}\n`,
  );
  mkdirSync(path.join(repo, "src"), { recursive: true });
  writeFileSync(
    path.join(repo, "src", "seed.mjs"),
    "export const seed = (x) => x + 1;\n",
  );
  writeFileSync(
    path.join(repo, "src", "seed.test.mjs"),
    'import assert from "node:assert/strict";\nimport { seed } from "./seed.mjs";\nassert.equal(seed(2), 3);\n',
  );
  git(repo, ["add", "."]);
  git(repo, ["commit", "-m", "init"]);

  git(repo, ["checkout", "-b", "feat"]);
  writeFileSync(
    path.join(repo, "src", "calc.mjs"),
    [
      "export function calc(a, b, flag) {",
      "  if (a < 0) return 0;",
      "  const sum = a + b;",
      "  if (flag && sum >= 10) return sum;",
      "  return sum;",
      "}",
      "",
    ].join("\n"),
  );
  mkdirSync(path.join(repo, "src", "fixtures"), { recursive: true });
  writeFileSync(
    path.join(repo, "src", "fixtures", "data.mjs"),
    "export const data = 1 + 2;\n",
  );
  writeFileSync(
    path.join(repo, "src", "calc.test.mjs"),
    [
      'import assert from "node:assert/strict";',
      'import { calc } from "./calc.mjs";',
      "assert.equal(calc(2, 3, false), 5);",
      "// Deliberately does not test negative a or flag/boundary >= 10.",
      "",
    ].join("\n"),
  );
  git(repo, ["add", "."]);
  git(repo, ["commit", "-m", "add calc"]);
  return repo;
}

describe("mutation checker", { concurrency: true }, () => {
  test("findMutations uses Vite AST for TS/TSX, covers all rules, and skips types, strings, comments, and sort boundary noise", () => {
    const source = [
      'import { x } from "./x.ts";',
      "export type Alias = { a: 0 | 1; b: true };",
      "interface Box { count: 1; ok: false; }",
      "export function check(a: number, b: number, flag: boolean, xs: number[]): number {",
      "  // a < b && a + b === 0",
      '  const msg = "a < b + 1" + "!";',
      "  const map = new Map<string, number>();",
      "  if (!flag) return 0;",
      "  if (a < b && a !== 1) return (a + b) as number;",
      "  let total = a - b;",
      "  total += 2;",
      "  xs.sort((l, r) => (l < r ? -1 : 0));",
      "  return flag ? total : 0;",
      "}",
      "",
    ].join("\n");
    const mutations = findMutations("src/check.ts", source, null);
    const labels = mutations.map((m) => m.label);

    assert.equal(
      mutations.some((m) => m.line <= 7),
      false,
      `unexpected mutation on skipped lines: ${JSON.stringify(mutations.filter((m) => m.line <= 7))}`,
    );
    assert.ok(labels.includes("disable guard: if (...) -> if (false)"));
    assert.ok(labels.includes("remove negation !"));
    assert.ok(labels.includes("boundary < to <="));
    assert.ok(labels.includes("flip < to >="));
    assert.ok(labels.includes("flip && to ||"));
    assert.ok(labels.includes("flip !== to ==="));
    assert.ok(labels.includes("flip + to -"));
    assert.ok(labels.includes("flip - to +"));
    assert.ok(labels.includes("flip += to -="));
    assert.ok(labels.includes("alter constant 0 to 1"));
    assert.ok(labels.includes("alter constant 1 to 0"));
    assert.ok(labels.includes("alter constant 2 to 3"));
    // Sort comparator skips boundary < to <= and 0 tie-break noise, but still flips < to >=.
    const sortMuts = mutations.filter((m) => m.line === 12).map((m) => m.label);
    assert.equal(sortMuts.includes("boundary < to <="), false);
    assert.equal(sortMuts.includes("alter constant 0 to 1"), false);
    assert.ok(sortMuts.includes("flip < to >="));

    // TSX parsing works with lang: "tsx".
    const tsxMuts = findMutations(
      "src/View.tsx",
      "export function View({ n }: { n: number }) { return <div>{n > 0 ? n : 0}</div>; }\n",
      null,
    );
    assert.ok(tsxMuts.some((m) => m.label === "boundary > to >="));

    const guardMut = mutations.find((m) => m.label.startsWith("disable guard"));
    assert.ok(guardMut);
    assert.match(applyMutation(source, guardMut), /if \(false\) return 0;/);
  });

  test("parseDiffLines extracts added and modified line numbers", () => {
    const diff = [
      "diff --git a/src/a.ts b/src/a.ts",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -5,0 +6,3 @@",
      "+line6",
      "+line7",
      "+line8",
      "@@ -20,2 +23 @@",
      "-old",
      "+new23",
      "@@ -30,2 +33,0 @@",
      "-deleted",
    ].join("\n");
    const map = parseDiffLines(diff);
    assert.deepEqual([...(map.get("src/a.ts") ?? [])], [6, 7, 8, 23]);
  });

  test("reports surviving mutants, skips excluded/test files, supports --files, and never edits working tree", () => {
    const repo = makeMutateRepo();
    const orig = readFileSync(path.join(repo, "src", "calc.mjs"), "utf8");
    const res = spawnSync(
      NODE,
      [MUTATE, "--jobs", "1", "--test-cmd", `${NODE} src/calc.test.mjs`],
      { cwd: repo, encoding: "utf8" },
    );
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /Survived mutants \(\d+\):/);
    assert.match(res.stdout, /Note: some survivors may be harmless/);
    assert.match(res.stdout, /src\/calc\.mjs:2:/);
    assert.match(res.stdout, /src\/calc\.mjs:4:/);
    assert.doesNotMatch(res.stdout, /src\/calc\.mjs:3:.*flip \+ to -/);
    assert.match(res.stdout, /src\/calc\.test\.mjs: test or non-source file/);
    assert.match(res.stdout, /src\/fixtures\/data\.mjs: excluded by config/);
    assert.equal(
      readFileSync(path.join(repo, "src", "calc.mjs"), "utf8"),
      orig,
    );
    assert.equal(git(repo, ["status", "--porcelain"]).trim(), "");

    // --files targets unchanged files regardless of git diff.
    const byFiles = spawnSync(
      NODE,
      [
        MUTATE,
        "--jobs",
        "1",
        "--files",
        "src/seed.mjs",
        "--test-cmd",
        `${NODE} src/seed.test.mjs`,
      ],
      { cwd: repo, encoding: "utf8" },
    );
    assert.equal(byFiles.status, 0, byFiles.stderr);
    assert.match(byFiles.stdout, /Mutation check: files \(src\/seed\.mjs\)/);
    assert.match(byFiles.stdout, /Summary: 2\/2 ran, 2 killed/);
  });

  test("catches a mutant that allocates off-heap memory without end via hard per-worker memory cap", () => {
    const repo = tempDir("mutate-oom-");
    git(repo, ["init", "-b", "main"]);
    git(repo, ["config", "user.name", "Mutate Test"]);
    git(repo, ["config", "user.email", "mutate@example.com"]);
    git(repo, ["config", "commit.gpgsign", "false"]);
    mkdirSync(path.join(repo, "src"), { recursive: true });
    writeFileSync(path.join(repo, "src", "seed.mjs"), "export const x = 1;\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-m", "init"]);

    git(repo, ["checkout", "-b", "oom"]);
    // Flipping false -> true enters an unbounded off-heap Buffer allocation loop.
    writeFileSync(
      path.join(repo, "src", "alloc.mjs"),
      [
        "export function run() {",
        "  const chunks = [];",
        "  while (false) chunks.push(Buffer.alloc(16_777_216, 0xff));",
        "  return chunks.length;",
        "}",
        "",
      ].join("\n"),
    );
    writeFileSync(
      path.join(repo, "src", "alloc.test.mjs"),
      'import assert from "node:assert/strict";\nimport { run } from "./alloc.mjs";\nassert.equal(run(), 0);\n',
    );
    git(repo, ["add", "."]);
    git(repo, ["commit", "-m", "add alloc"]);

    const res = spawnSync(
      NODE,
      [
        MUTATE,
        "--jobs",
        "1",
        "--memory-mb",
        "128",
        "--timeout",
        "20",
        "--files",
        "src/alloc.mjs",
        "--test-cmd",
        `${NODE} src/alloc.test.mjs`,
      ],
      { cwd: repo, encoding: "utf8" },
    );
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /1 by memory limit/);
    assert.match(res.stdout, /0 survived/);

    // A limit the unchanged tests do not fit in is named, not called a failure.
    writeFileSync(
      path.join(repo, "src", "alloc.test.mjs"),
      'import "./alloc.mjs";\nconst all = [];\nfor (let i = 0; i < 200; i++) all.push(Buffer.alloc(16_777_216, 0xff));\n',
    );
    git(repo, ["commit", "-am", "outgrow the limit"]);
    const small = spawnSync(
      NODE,
      [
        MUTATE,
        "--jobs",
        "1",
        "--memory-mb",
        "128",
        "--files",
        "src/alloc.mjs",
        "--test-cmd",
        `${NODE} src/alloc.test.mjs`,
      ],
      { cwd: repo, encoding: "utf8" },
    );
    assert.match(
      small.stdout + small.stderr,
      /ran out of memory \(limit 128 MB, raise it with --memory-mb\)/,
    );
  });

  test("stops early when timeout is reached and reports round-robin interleaving", () => {
    const repo = makeMutateRepo();
    const res = spawnSync(
      NODE,
      [
        MUTATE,
        "--jobs",
        "1",
        "--timeout",
        "1",
        "--test-cmd",
        "sleep 0.35 && true",
      ],
      { cwd: repo, encoding: "utf8" },
    );
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /Stopped early: time limit reached/);
    assert.match(res.stdout, /interleaved round-robin/);
  });

  test("cleans up disk temp directories and detached children on SIGINT", async () => {
    const repo = makeMutateRepo();
    const tmpRoot = tempDir("mutate-root-");
    const pidFile = path.join(repo, ".git", "detached.pid");
    const child = spawn(
      NODE,
      [
        MUTATE,
        "--jobs",
        "1",
        "--timeout",
        "30",
        "--test-cmd",
        `setsid sleep 30 </dev/null >/dev/null 2>&1 & echo $! > "${pidFile}"; sleep 30`,
      ],
      {
        cwd: repo,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, BUDGET_BUDDY_TMP_ROOT: tmpRoot },
      },
    );
    const start = Date.now();
    while (
      (!existsSync(pidFile) || !readFileSync(pidFile, "utf8").trim()) &&
      Date.now() - start < 5000
    ) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(
      existsSync(pidFile),
      true,
      "mutate test command never started",
    );
    const detachedPid = Number(readFileSync(pidFile, "utf8").trim());
    assert.ok(detachedPid > 0 && isPidAlive(detachedPid));
    const duringDirs = readdirSync(tmpRoot).filter((n) => n.startsWith("run-"));
    assert.ok(duringDirs.length >= 1, "expected run dir on disk while running");

    assert.ok(child.pid);
    process.kill(child.pid, "SIGINT");
    await new Promise<void>((resolve) => child.on("close", () => resolve()));

    // Wait briefly for kernel process teardown after SIGKILL.
    const killWait = Date.now();
    while (isPidAlive(detachedPid) && Date.now() - killWait < 2000) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(
      isPidAlive(detachedPid),
      false,
      `detached grandchild ${detachedPid} survived SIGINT`,
    );
    assert.deepEqual(
      readdirSync(tmpRoot),
      [],
      "temp run directories leaked after SIGINT",
    );
  });

  for (const mode of ["systemd", "fallback"] as const) {
    test(`stops detached grandchild processes on timeout (${mode})`, async () => {
      const repo = makeMutateRepo();
      const tmpRoot = tempDir(`mutate-detach-${mode}-`);
      const pidFile = path.join(repo, ".git", `detached-${mode}.pid`);
      const check = (seconds: number) => {
        return spawnSync(
          NODE,
          [
            MUTATE,
            "--jobs",
            "1",
            "--timeout",
            String(seconds),
            "--files",
            "src/seed.mjs",
            "--test-cmd",
            // Baseline succeeds quickly; mutated run spawns a setsid grandchild and hangs.
            `${NODE} src/seed.test.mjs || (setsid sleep 30 </dev/null >/dev/null 2>&1 & echo $! > "${pidFile}"; sleep 30)`,
          ],
          {
            cwd: repo,
            encoding: "utf8",
            env: {
              ...process.env,
              BUDGET_BUDDY_TMP_ROOT: tmpRoot,
              ...(mode === "fallback" ? { BB_MUTATE_NO_SYSTEMD: "1" } : {}),
            },
          },
        );
      };
      // On a busy machine the child may not have started when time is up.
      let res = check(1.2);
      for (const seconds of [4, 12])
        if (!existsSync(pidFile)) res = check(seconds);
      assert.equal(res.status, 0, res.stderr);
      assert.equal(existsSync(pidFile), true, "detached child never started");
      const detachedPid = Number(readFileSync(pidFile, "utf8").trim());
      assert.ok(detachedPid > 0);
      const waitStart = Date.now();
      while (isPidAlive(detachedPid) && Date.now() - waitStart < 2000) {
        await new Promise((r) => setTimeout(r, 20));
      }
      assert.equal(
        isPidAlive(detachedPid),
        false,
        `detached grandchild ${detachedPid} survived timeout (${mode})`,
      );
      assert.deepEqual(
        readdirSync(tmpRoot),
        [],
        `temp run directories leaked after timeout (${mode})`,
      );
    });
  }
});

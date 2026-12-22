import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { CandidateRecord } from "./candidate.ts";
import { parseConfig, selectGates, type Gate } from "./config.ts";
import {
  CLI,
  PASS,
  TEST_PROVIDERS,
  createHarness,
  factoryDir,
  mergeArgs,
  waitExit,
  waitUntil,
} from "./testutil.ts";

const h = createHarness();
after(() => h.cleanup());

const CANDIDATE = [
  "candidate",
  "item/002-factory",
  "--builder",
  "grok-4.7",
  "--item",
  "2",
];
const WEB: Gate[] = [
  "echo install",
  {
    run: "echo full",
    paths: ["web/**"],
    otherwise: {
      run: "echo server",
      paths: ["server/**"],
      otherwise: "echo fast",
    },
  },
  { run: "echo release", paths: ["Dockerfile"] },
];

function branchWith(repo: string, files: Record<string, string>): void {
  h.git(repo, ["checkout", "-b", "item/002-factory"]);
  for (const [file, text] of Object.entries(files))
    h.commitFile(repo, file, text, `edit ${file}`);
  h.git(repo, ["checkout", "main"]);
}

function record(repo: string, sha: string): CandidateRecord {
  const file = path.join(factoryDir(repo), "records", `${sha}.json`);
  return JSON.parse(readFileSync(file, "utf8")) as CandidateRecord;
}

const commands = (rec: CandidateRecord) => rec.results.map((r) => r.command);

function running(pid: number): boolean {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2)[0] !== "Z";
  } catch {
    return false;
  }
}

const gatesDir = (repo: string) =>
  path.join(h.testHome(), ".cache", `${path.basename(repo)}-gates`);

const hasSystemd =
  spawnSync("systemd-run", ["--user", "--scope", "-q", "true"]).status === 0;

describe("gates by changed files", { concurrency: true }, () => {
  test("skips untouched gates, records them, and --full runs all", async () => {
    const repo = h.initRepo(WEB, "factory-paths-", {
      extra: { known: ["server/**", "**.md"] },
    });
    branchWith(repo, { "server/a.txt": "a\n" });
    const sha = await h.prepareCandidate(repo);
    const rec = record(repo, sha);
    assert.deepEqual(commands(rec), ["echo install", "echo server"]);
    assert.deepEqual(rec.skipped, ["echo full", "echo release"]);

    const full = await h.runCli(repo, [...CANDIDATE, "--full"]);
    assert.equal(full.status, 0, full.stderr);
    assert.deepEqual(commands(record(repo, sha)), [
      "echo install",
      "echo full",
      "echo release",
    ]);
    assert.equal((await h.runCli(repo, mergeArgs(sha))).status, 0);
  });

  test("an unknown path or a gate file runs everything", async () => {
    for (const [file, extra] of [
      ["surprise/x", []],
      ["tools/factory/gates.json", ["--allow-gate-changes"]],
    ] as const) {
      const repo = h.initRepo(WEB);
      const text =
        file === "tools/factory/gates.json"
          ? // A branch that empties the list changes nothing: main's is read.
            `${JSON.stringify({ gates: [PASS], providers: TEST_PROVIDERS })}\n`
          : "x\n";
      branchWith(repo, { [file]: text });
      const sha = await h.prepareCandidate(repo, "grok-4.7", [...extra]);
      assert.deepEqual(commands(record(repo, sha)), [
        "echo install",
        "echo full",
        "echo release",
      ]);
    }
  });

  test("merge works out the gates again, and reads old records", async () => {
    const repo = h.initRepo(WEB, "factory-recheck-", {
      extra: { known: ["server/**"] },
    });
    branchWith(repo, { "web/a.txt": "a\n" });
    const sha = await h.prepareCandidate(repo);
    const file = path.join(factoryDir(repo), "records", `${sha}.json`);
    const rec = record(repo, sha);
    writeFileSync(
      file,
      JSON.stringify({ ...rec, results: rec.results.slice(0, 1) }),
    );
    assert.match(
      (await h.runCli(repo, mergeArgs(sha))).stderr,
      /does not cover/,
    );

    const plain = h.initRepo();
    h.makeBranch(plain);
    const old = await h.prepareCandidate(plain);
    const oldRecord = record(plain, old);
    for (const key of [
      "known",
      "providers",
      "skipped",
      "full",
      "patchId",
      "createdAt",
    ] as const)
      delete oldRecord[key];
    writeFileSync(
      path.join(factoryDir(plain), "records", `${old}.json`),
      JSON.stringify(oldRecord),
    );
    const merged = await h.runCli(plain, mergeArgs(old));
    assert.equal(merged.status, 0, merged.stderr);
  });

  test("this repository's config picks the intended gates", () => {
    const config = parseConfig(
      readFileSync(
        path.join(path.dirname(fileURLToPath(import.meta.url)), "gates.json"),
        "utf8",
      ),
      "gates.json",
    );
    const run = (...files: string[]) =>
      selectGates(config, files, false)
        .run.map((command) =>
          command.includes("check:release")
            ? "release"
            : command.includes("check:full")
              ? "full"
              : command.includes("playwright test smoke")
                ? "server"
                : command.includes("playwright test")
                  ? "browser"
                  : command.includes("check:fast")
                    ? "fast"
                    : "install",
        )
        .join(" ");
    assert.equal(run("README.md"), "install fast");
    assert.equal(run("apps/web/src/a.tsx"), "install browser");
    assert.equal(run("packages/domain/src/a.ts"), "install browser");
    assert.equal(run("apps/server/src/routes.ts"), "install server");
    assert.equal(run("apps/server/src/app.ts"), "install server release");
    assert.equal(run("packages/db/a.sql"), "install server release");
    assert.equal(run("packages/connectors/src/a.ts"), "install server");
    assert.equal(run("tools/factory/cli.ts"), "install full");
    assert.equal(run("package.json", "apps/web/src/a.tsx"), "install full");
    assert.equal(run("new-thing/a"), "install full release");
  });
});

describe("nothing left behind", { concurrency: true }, () => {
  // Writes its temporary folder and process ids to $OUT.
  const note = 'printf "%s\\n" "$TMPDIR" > "$OUT"; touch "$TMPDIR/scratch"';

  async function check(
    gate: string,
    expected: RegExp | null,
    extra: Record<string, unknown> = {},
  ) {
    const repo = h.initRepo([gate], "factory-tmp-", { extra });
    h.makeBranch(repo);
    const out = path.join(h.tempDir("out-"), "tmp");
    const result = await h.runCli(repo, CANDIDATE, { OUT: out });
    if (expected) assert.match(result.stderr, expected);
    else assert.equal(result.status, 0, result.stderr);
    const tmp = readFileSync(out, "utf8").split("\n")[0]!;
    assert.equal(path.dirname(tmp), gatesDir(repo));
    assert.equal(existsSync(tmp), false);
    return readFileSync(out, "utf8").split("\n");
  }

  test("the temporary folder goes after success, failure and time-out", async () => {
    await check(note, null);
    await check(`${note}; false`, /gate failed/);
    await check(`${note}; sleep 30`, /gate timed out/, { timeoutSec: 1 });
  });

  test(
    "a gate runs in a memory-limited scope that takes strays with it",
    { skip: !hasSystemd && "no systemd user session" },
    async () => {
      const lines = await check(
        `${note}; cat /sys/fs/cgroup$(cut -d: -f3 /proc/self/cgroup)/memory.max >> "$OUT"; ` +
          `cut -d: -f3 /proc/self/cgroup >> "$OUT"; ` +
          `(cd / && TMPDIR=/ setsid sleep 30 </dev/null >/dev/null 2>&1 & echo $! >> "$OUT")`,
        null,
        { memory: "512M" },
      );
      assert.equal(lines[1], String(512 * 1024 * 1024));
      assert.match(lines[2]!, /\/factory-factory-tmp-.*\.scope$/);
      await waitUntil(() => !running(Number(lines[3])), "stray to die");
    },
  );

  test("without systemd it runs without a scope and says so once", async () => {
    const repo = h.initRepo([PASS, "true"]);
    h.makeBranch(repo);
    const bin = h.tempDir("nosystemd-");
    writeFileSync(path.join(bin, "systemd-run"), "#!/bin/sh\nexit 1\n");
    chmodSync(path.join(bin, "systemd-run"), 0o755);
    const result = await h.runCli(repo, CANDIDATE, {
      PATH: `${bin}:${process.env.PATH}`,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr.match(/without a scope/g)?.length, 1);
  });

  test("Ctrl-C lets the gate clean up, then removes everything", async () => {
    const repo = h.initRepo([
      `trap 'echo cleaned >> "$OUT"; exit 1' TERM INT; ${note}; sleep 30 & echo $! >> "$OUT"; wait`,
    ]);
    h.makeBranch(repo);
    const out = path.join(h.tempDir("out-"), "tmp");
    const child = h.spawnCli(repo, CANDIDATE, { OUT: out });
    const read = () =>
      existsSync(out) ? readFileSync(out, "utf8").split("\n") : [];
    await waitUntil(() => read().length >= 3, "gate to start");
    process.kill(child.pid!, "SIGINT");
    assert.equal((await waitExit(child)).code, 130);
    const [tmp, sleeper, cleaned] = read();
    assert.equal(cleaned, "cleaned");
    assert.equal(existsSync(tmp!), false);
    await waitUntil(() => !running(Number(sleeper)), "sleep to die");
    assert.deepEqual(readdirSync(path.join(factoryDir(repo), "worktrees")), []);
  });
});

describe("rebase", { concurrency: true }, () => {
  const generate = "cat routes.ts > openapi.json";

  function conflicted(other: boolean): string {
    const repo = h.initRepo([PASS], "factory-rebase-", {
      extra: {
        rebase: {
          join: ["routes.ts"],
          regenerate: ["openapi.json"],
          command: generate,
        },
      },
    });
    const write = (files: Record<string, string>) => {
      for (const [file, text] of Object.entries(files))
        h.commitFile(repo, file, text, `edit ${file}`);
    };
    write({ "routes.ts": "top\n", "openapi.json": "top\n", "c.txt": "c\n" });
    h.git(repo, ["checkout", "-b", "item/002-factory"]);
    write({
      "routes.ts": "top\nbranch\n",
      "openapi.json": "top\nbranch\n",
      ...(other ? { "c.txt": "branch\n" } : {}),
    });
    h.git(repo, ["checkout", "main"]);
    write({
      "routes.ts": "top\nmain\n",
      "openapi.json": "top\nmain\n",
      ...(other ? { "c.txt": "main\n" } : {}),
    });
    return repo;
  }

  const show = (repo: string, file: string) =>
    h.git(repo, ["show", `item/002-factory:${file}`]);

  test("joins and regenerates, and commits the result", async () => {
    const repo = conflicted(false);
    const result = await h.runCli(repo, ["rebase", "item/002-factory"]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(show(repo, "routes.ts"), "top\nmain\nbranch\n");
    assert.equal(show(repo, "openapi.json"), "top\nmain\nbranch\n");
    h.git(repo, ["merge-base", "--is-ancestor", "main", "item/002-factory"]);
    assert.equal(
      h.git(repo, ["worktree", "list"]).trim().split("\n").length,
      1,
    );
  });

  test("names a real conflict, leaves it open, and resumes", async () => {
    const repo = conflicted(true);
    const result = await h.runCli(repo, ["rebase", "item/002-factory"]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /conflicts in: c\.txt\n/);
    const dir = /The rebase is open in (.*?)\. Resolve/.exec(
      result.stderr,
    )![1]!;
    assert.equal(
      h.git(dir, ["diff", "--name-only", "--diff-filter=U"]),
      "c.txt\n",
    );
    writeFileSync(path.join(dir, "c.txt"), "both\n");
    h.git(dir, ["add", "c.txt"]);
    const again = await h.runCli(repo, ["rebase", "item/002-factory"]);
    assert.equal(again.status, 0, again.stderr);
    assert.equal(show(repo, "c.txt"), "both\n");
    assert.equal(existsSync(dir), false);
  });
});

describe("reviewed patch and providers", { concurrency: true }, () => {
  test("accepts a rebased commit only with the same patch", async () => {
    const repo = h.initRepo();
    h.makeBranch(repo);
    const reviewed = await h.prepareCandidate(repo);
    h.commitFile(repo, "main.txt", "main\n", "move main");
    const rebased = await h.prepareCandidate(repo);
    assert.notEqual(rebased, reviewed);

    h.git(repo, ["checkout", "item/002-factory"]);
    // Whitespace only: a looser patch ID would call this the same change.
    h.commitFile(repo, "feature.txt", "  feature\n", "indent");
    h.git(repo, ["checkout", "main"]);
    const changed = await h.prepareCandidate(repo);
    const reviewedArgs = ["--reviewed", reviewed];
    const refused = await h.runCli(
      repo,
      mergeArgs(changed, "claude-sonnet-5.6", reviewedArgs),
    );
    assert.match(refused.stderr, /patch differs/);
    const ok = await h.runCli(
      repo,
      mergeArgs(rebased, "claude-sonnet-5.6", reviewedArgs),
    );
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(
      h.git(repo, ["log", "-1", "--format=%B", "main"]),
      new RegExp(`Factory-Reviewed: ${reviewed}`),
    );
  });

  test("changed providers count as a config change", async () => {
    const repo = h.initRepo();
    h.makeBranch(repo);
    const sha = await h.prepareCandidate(repo);
    h.writeConfig(repo, {
      providers: { ...TEST_PROVIDERS, google: ["gemini", "bison"] },
    });
    h.git(repo, ["commit", "-am", "providers"]);
    assert.match(
      (await h.runCli(repo, mergeArgs(sha))).stderr,
      /gate config changed/,
    );
  });
});

describe("hook", () => {
  test("setup blocks code on main and allows backlog and documents", async () => {
    const repo = h.initRepo();
    h.git(repo, ["config", "--unset", "core.hooksPath"]);
    // The hook runs the CLI that installed it.
    const setup = await h.runCli(repo, ["setup"]);
    assert.equal(setup.status, 0, setup.stderr);
    const hook = path.join(repo, ".git", "hooks", "pre-commit");
    assert.match(readFileSync(hook, "utf8"), new RegExp(CLI));
    assert.equal((await h.runCli(repo, ["setup"])).status, 0);

    const commit = (file: string) => {
      mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
      writeFileSync(path.join(repo, file), `${file}\n`);
      h.git(repo, ["add", file]);
      return spawnSync("git", ["commit", "-m", file], {
        cwd: repo,
        encoding: "utf8",
      });
    };
    assert.equal(commit("backlog/note.md").status, 0);
    assert.equal(commit("docs/guide.md").status, 0);
    const blocked = commit("code.ts");
    assert.notEqual(blocked.status, 0);
    assert.match(blocked.stderr, /code\.ts/);
    h.git(repo, ["checkout", "-b", "work"]);
    assert.equal(commit("code.ts").status, 0);

    writeFileSync(hook, "#!/bin/sh\nexit 0\n");
    const kept = await h.runCli(repo, ["setup"]);
    assert.notEqual(kept.status, 0);
    assert.equal(readFileSync(hook, "utf8"), "#!/bin/sh\nexit 0\n");
  });
});

describe("doctor", () => {
  const quiet = { doctor: { minFreeGB: 0, maxLoad: 10_000 } };
  const hourAgo = new Date(Date.now() - 3_600_000);
  const age = (dir: string) => {
    for (const name of readdirSync(dir))
      utimesSync(path.join(dir, name), hourAgo, hourAgo);
    utimesSync(dir, hourAgo, hourAgo);
  };

  test("reports, and --clean removes only old leftovers that are unused", async () => {
    const agents = h.tempDir("doc-agents-");
    const repo = h.initRepo([PASS], "factory-doc-", {
      extra: { doctor: { ...quiet.doctor, caches: [agents] } },
    });
    const tmp = h.tempDir("doc-tmp-");
    const thinking = path.join(agents, "x");
    const make = (dir: string, name: string) => {
      const full = path.join(dir, name);
      mkdirSync(full, { recursive: true });
      writeFileSync(path.join(full, "f"), "x");
      return full;
    };
    const old = make(tmp, "factory-old");
    const cached = make(gatesDir(repo), "999999999-dead");
    const used = make(tmp, "factory-used");
    const fresh = make(tmp, "factory-fresh");
    const foreign = make(tmp, "other-old");
    make(agents, "x");
    for (const dir of [old, cached, used, foreign, thinking]) age(dir);
    const user = spawn("sleep", ["30"], { cwd: used, stdio: "ignore" });
    try {
      const env = { TMPDIR: tmp };
      const report = await h.runCli(repo, ["doctor"], env);
      assert.equal(report.status, 1, report.stdout + report.stderr);
      assert.match(report.stdout, /memory: .* GB available/);
      assert.match(report.stdout, /load: /);
      assert.match(report.stdout, /factory-old, left over/);
      assert.match(report.stdout, /factory-used, in use/);
      assert.equal(existsSync(old), true);

      await h.runCli(repo, ["doctor", "--clean"], env);
      assert.deepEqual(
        [old, cached, used, fresh, foreign, thinking].map((dir) =>
          existsSync(dir),
        ),
        [false, false, true, true, true, true],
      );
    } finally {
      user.kill("SIGKILL");
    }
  });

  test(
    "stops an old scope whose candidate is gone",
    { skip: !hasSystemd && "no systemd user session" },
    async () => {
      const repo = h.initRepo([PASS], "factory-scope-", { extra: quiet });
      const unit = `factory-test-999999999-${Math.floor(hourAgo.getTime() / 1000)}-${process.pid}.scope`;
      const child = spawn(
        "systemd-run",
        [
          "--user",
          "--scope",
          "-q",
          "--collect",
          `--unit=${unit}`,
          "sleep",
          "30",
        ],
        { stdio: "ignore" },
      );
      try {
        await waitUntil(
          () =>
            spawnSync("systemctl", ["--user", "is-active", "-q", unit])
              .status === 0,
          "scope",
        );
        const env = { TMPDIR: h.tempDir("doc-tmp-") };
        const report = await h.runCli(repo, ["doctor"], env);
        assert.equal(report.status, 1);
        assert.match(report.stdout, new RegExp(`${unit}.*left over`));
        await h.runCli(repo, ["doctor", "--clean"], env);
        await waitExit(child);
      } finally {
        child.kill("SIGKILL");
        spawnSync("systemctl", ["--user", "stop", unit]);
      }
    },
  );

  test("low memory and a slower gate need action", async () => {
    const repo = h.initRepo([PASS], "factory-slow-", {
      extra: { doctor: { minFreeGB: 1_000_000, maxLoad: 10_000 } },
    });
    const records = path.join(factoryDir(repo), "records");
    mkdirSync(records, { recursive: true });
    [2000, 2000, 2000, 9000].forEach((durationMs, i) =>
      writeFileSync(
        path.join(records, `${i}.json`),
        JSON.stringify({
          createdAt: i,
          results: [{ command: "slowgate", durationMs }],
        }),
      ),
    );
    const result = await h.runCli(repo, ["doctor"], {
      TMPDIR: h.tempDir("doc-tmp-"),
    });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /below 1000000 GB/);
    assert.match(
      result.stdout,
      /slower gate: slowgate took 9\.0s, usually 2\.0s/,
    );
  });
});

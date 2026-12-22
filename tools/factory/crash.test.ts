import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";
import { acquireLock } from "./lock.ts";
import {
  PASS,
  createHarness,
  hasOpenFile,
  mergeArgs,
  waitExit,
  waitUntil,
} from "./testutil.ts";

const FULL_CRASH = process.env.FACTORY_FULL_CRASH === "1";
const h = createHarness();
after(() => h.cleanup());

async function killedBeforeCheckout(
  prefix = "factory-repo-",
  setupBranch?: (repo: string) => void,
): Promise<{ repo: string; sha: string; old: string }> {
  const repo = h.initRepo([PASS], prefix);
  if (setupBranch) setupBranch(repo);
  else h.makeBranch(repo);
  const sha = await h.prepareCandidate(repo);
  const old = h.git(repo, ["rev-parse", "main"]).trim();
  const bin = h.installGitWrapper(h.tempDir("wrap-"));
  await h.runCli(repo, mergeArgs(sha), {
    PATH: `${bin}:${process.env.PATH ?? ""}`,
    GIT_WRAP_KILL_ON: "-u",
  });
  assert.notEqual(h.git(repo, ["rev-parse", "main"]).trim(), old);
  assert.notEqual(h.git(repo, ["status", "--porcelain"]).trim(), "");
  return { repo, sha, old };
}

describe("factory crash and recovery", { concurrency: true }, () => {
  test("late dirty checks refuse tracked and untracked files", async () => {
    await Promise.all(
      (["tracked", "untracked"] as const).map(async (kind) => {
        const repo = h.initRepo();
        h.makeBranch(repo);
        const sha = await h.prepareCandidate(repo);
        const main = h.git(repo, ["rev-parse", "main"]).trim();
        const bin = h.installGitWrapper(h.tempDir("wrap-"));
        const result = await h.runCli(repo, mergeArgs(sha), {
          PATH: `${bin}:${process.env.PATH ?? ""}`,
          GIT_WRAP_HOOK: "commit-tree",
          GIT_WRAP_DIRTY: kind,
          GIT_WRAP_HOOK_FILE: path.join(repo, ".git", "hook-hit"),
        });
        assert.notEqual(result.status, 0, kind);
        assert.match(result.stderr, /dirty/);
        assert.equal(h.git(repo, ["rev-parse", "main"]).trim(), main);
      }),
    );
  });

  test("crash sample reruns cleanly", async () => {
    const repo = h.initRepo();
    h.makeBranch(repo);
    const sha = await h.prepareCandidate(repo);
    const wrap = h.tempDir("wrap-");
    const bin = h.installGitWrapper(wrap);
    const countFile = path.join(wrap, "count");
    writeFileSync(countFile, "0");
    const probeRepo = h.tempDir("probe-");
    spawnSync("cp", ["-a", `${repo}/.`, probeRepo]);
    const probe = await h.runCli(probeRepo, mergeArgs(sha), {
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      GIT_WRAP_COUNT: countFile,
      GIT_WRAP_KILL_AT: "0",
    });
    assert.equal(probe.status, 0, probe.stderr);
    const calls = Number(readFileSync(countFile, "utf8").trim());
    const points = FULL_CRASH
      ? Array.from({ length: calls }, (_, i) => i + 1)
      : [1, calls];
    await Promise.all(
      points.map(async (n) => {
        const one = h.tempDir("crash-");
        spawnSync("cp", ["-a", `${repo}/.`, one]);
        const oneWrap = h.tempDir("wrap-");
        const oneBin = h.installGitWrapper(oneWrap);
        const oneCount = path.join(oneWrap, "count");
        writeFileSync(oneCount, "0");
        const child = h.spawnCli(one, mergeArgs(sha), {
          PATH: `${oneBin}:${process.env.PATH ?? ""}`,
          GIT_WRAP_COUNT: oneCount,
          GIT_WRAP_KILL_AT: String(n),
        });
        await waitExit(child);
        const rerun = await h.runCli(one, mergeArgs(sha));
        assert.equal(rerun.status, 0, `kill ${n}: ${rerun.stderr}`);
        const merges = h
          .git(one, ["log", "--format=%s", "main"])
          .trim()
          .split("\n")
          .filter((line) => line === "Merge item 2");
        assert.equal(merges.length, 1);
        assert.equal(h.git(one, ["status", "--porcelain"]).trim(), "");
      }),
    );
  });

  test("a kill between the ref and the checkout is finished by a rerun", async () => {
    const { repo, sha } = await killedBeforeCheckout();
    const rerun = await h.runCli(repo, mergeArgs(sha));
    assert.equal(rerun.status, 0, rerun.stderr);
    assert.match(rerun.stdout, /already merged/);
    assert.equal(h.git(repo, ["status", "--porcelain"]).trim(), "");
  });

  test("auto-finish refuses when main moved on, when edits are staged, or when an ignored file is in the way", async () => {
    // Condition 1: main has moved on after the merge commit (index still holds old main).
    const moved = await killedBeforeCheckout();
    const mergedSha = h.git(moved.repo, ["rev-parse", "main"]).trim();
    const mergedTree = h
      .git(moved.repo, ["rev-parse", `${mergedSha}^{tree}`])
      .trim();
    const nextMain = h
      .git(moved.repo, [
        "commit-tree",
        mergedTree,
        "-p",
        mergedSha,
        "-m",
        "later commit on main",
      ])
      .trim();
    h.git(moved.repo, ["update-ref", "refs/heads/main", nextMain, mergedSha]);
    const refusedMoved = await h.runCli(moved.repo, mergeArgs(moved.sha));
    assert.notEqual(refusedMoved.status, 0);
    assert.match(
      refusedMoved.stderr,
      /checkout could not be brought up to date/,
    );
    assert.equal(h.git(moved.repo, ["rev-parse", "main"]).trim(), nextMain);

    // Condition 2: something is staged in the index on top of old main.
    const staged = await killedBeforeCheckout();
    writeFileSync(path.join(staged.repo, "README.md"), "staged edit\n");
    h.git(staged.repo, ["add", "README.md"]);
    const refusedStaged = await h.runCli(staged.repo, mergeArgs(staged.sha));
    assert.notEqual(refusedStaged.status, 0);
    assert.match(
      refusedStaged.stderr,
      /checkout could not be brought up to date/,
    );
    assert.equal(
      readFileSync(path.join(staged.repo, "README.md"), "utf8"),
      "staged edit\n",
    );

    // Condition 3: an ignored file sits in the way of the incoming merge.
    const blocked = await killedBeforeCheckout("factory-ignored-", (repo) => {
      h.git(repo, ["checkout", "-b", "item/002-factory"]);
      writeFileSync(path.join(repo, "ignored.txt"), "tracked\n");
      h.git(repo, ["add", "-f", "ignored.txt"]);
      h.git(repo, ["commit", "-m", "track ignored"]);
      h.git(repo, ["checkout", "main"]);
    });
    writeFileSync(path.join(blocked.repo, "ignored.txt"), "local secret\n");
    const refusedIgnored = await h.runCli(blocked.repo, mergeArgs(blocked.sha));
    assert.notEqual(refusedIgnored.status, 0);
    assert.match(refusedIgnored.stderr, /ignored file would be overwritten/);
    assert.equal(
      readFileSync(path.join(blocked.repo, "ignored.txt"), "utf8"),
      "local secret\n",
    );
  });

  test("a half-updated checkout with edits is refused and printed commands work when path has spaces", async () => {
    await Promise.all(
      (
        [
          ["feature.txt", "half"],
          ["README.md", "my edit\n"],
        ] as const
      ).map(async ([file, text]) => {
        const { repo, sha } = await killedBeforeCheckout(
          "factory repo with spaces-",
        );
        writeFileSync(path.join(repo, file), text);
        const rerun = await h.runCli(repo, mergeArgs(sha));
        assert.notEqual(rerun.status, 0);
        assert.equal(readFileSync(path.join(repo, file), "utf8"), text);

        const look = /^Look first: (.*)$/m.exec(rerun.stderr);
        const finish = /^Then finish: (.*)$/m.exec(rerun.stderr);
        assert.ok(look, rerun.stderr);
        assert.ok(finish, rerun.stderr);

        const lookRun = spawnSync("sh", ["-c", look[1]!], { encoding: "utf8" });
        assert.equal(lookRun.status, 0, lookRun.stderr || look[1]);

        const finishRun = spawnSync("sh", ["-c", finish[1]!], {
          encoding: "utf8",
        });
        assert.equal(finishRun.status, 0, finishRun.stderr || finish[1]);

        const last = await h.runCli(repo, mergeArgs(sha));
        assert.equal(last.status, 0, last.stderr);
        assert.equal(h.git(repo, ["status", "--porcelain"]).trim(), "");
      }),
    );
  });

  test("git killed while moving main leaves a merge that can be rerun", async () => {
    const repo = h.initRepo();
    h.makeBranch(repo);
    const sha = await h.prepareCandidate(repo);
    const old = h.git(repo, ["rev-parse", "main"]).trim();
    const hook = path.join(
      repo,
      ".git",
      "empty-hooks",
      "reference-transaction",
    );
    writeFileSync(
      hook,
      '#!/bin/sh\nif [ "$1" = prepared ] && grep -q refs/heads/main; then kill -9 $PPID; fi\n',
    );
    chmodSync(hook, 0o755);
    assert.notEqual((await h.runCli(repo, mergeArgs(sha))).status, 0);
    rmSync(hook);
    assert.equal(h.git(repo, ["rev-parse", "main"]).trim(), old);
    assert.equal(h.git(repo, ["status", "--porcelain"]).trim(), "");
    const locked = await h.runCli(repo, mergeArgs(sha));
    assert.match(locked.stderr, /git lock file exists/);
    rmSync(path.join(repo, ".git", "refs", "heads", "main.lock"));
    rmSync(path.join(repo, ".git", "HEAD.lock"), { force: true });
    const rerun = await h.runCli(repo, mergeArgs(sha));
    assert.equal(rerun.status, 0, rerun.stderr);
  });

  test("an edit made just before the checkout update survives", async () => {
    await Promise.all(
      (
        [
          ["tracked", "README.md", 0],
          ["incoming", "feature.txt", 1],
        ] as const
      ).map(async ([dirty, file, status]) => {
        const repo = h.initRepo();
        h.makeBranch(repo);
        const sha = await h.prepareCandidate(repo);
        const bin = h.installGitWrapper(h.tempDir("wrap-"));
        const result = await h.runCli(repo, mergeArgs(sha), {
          PATH: `${bin}:${process.env.PATH ?? ""}`,
          GIT_WRAP_HOOK: "-u",
          GIT_WRAP_DIRTY: dirty,
          GIT_WRAP_HOOK_FILE: path.join(repo, ".git", "hook-hit"),
        });
        assert.equal(result.status, status, result.stderr);
        assert.match(
          readFileSync(path.join(repo, file), "utf8"),
          dirty === "tracked" ? /^dirty/ : /^mine/,
        );
      }),
    );
  });

  test("merge waits for the state lock", async () => {
    const repo = h.initRepo();
    h.makeBranch(repo);
    const sha = await h.prepareCandidate(repo);
    const old = h.git(repo, ["rev-parse", "main"]).trim();
    const release = acquireLock(path.join(repo, ".git", "factory"), "state");
    const child = h.spawnCli(repo, mergeArgs(sha));
    assert.ok(child.pid);
    await waitUntil(() => {
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(
          `merge exited early (${child.exitCode}) without waiting for state lock`,
        );
      }
      return hasOpenFile(child.pid!, "/state.lock.db");
    }, "merge opening state.lock.db");
    assert.equal(child.exitCode, null);
    assert.equal(h.git(repo, ["rev-parse", "main"]).trim(), old);
    release();
    assert.equal((await waitExit(child)).code, 0);
    assert.notEqual(h.git(repo, ["rev-parse", "main"]).trim(), old);
  });
});

import assert from "node:assert/strict";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";
import { gateFilesChanged, type CandidateRecord } from "./candidate.ts";
import {
  FAIL,
  PASS,
  TEST_PROVIDERS,
  candidateSha,
  createHarness,
  factoryDir,
  mergeArgs,
  waitExit,
  waitUntil,
} from "./testutil.ts";

const h = createHarness();
after(() => h.cleanup());

describe("factory cli", { concurrency: true }, () => {
  test("status, passing merge, and gate durations recorded and printed", async () => {
    const repo = h.initRepo();
    h.writeItem(repo, 3, "ready", "[1]");
    h.writeItem(repo, 4, "ready", "[3]");
    h.git(repo, ["add", "backlog"]);
    h.git(repo, ["commit", "-m", "items"]);
    const status = await h.runCli(repo, ["status"]);
    assert.match(status.stdout, /# ready\n3 Item 3/);
    assert.match(status.stdout, /# blocked\n4 Item 4 needs 3/);
    h.makeBranch(repo);
    const branchBefore = h.git(repo, ["rev-parse", "item/002-factory"]).trim();
    const cand = await h.runCli(repo, [
      "candidate",
      "item/002-factory",
      "--builder",
      "grok-4.7",
      "--item",
      "2",
    ]);
    assert.equal(cand.status, 0, cand.stderr);
    assert.match(cand.stdout, /gate 1 \(\d+\.\d{2}s\): :/);
    const sha = candidateSha(cand.stdout);
    const rec = JSON.parse(
      readFileSync(
        path.join(factoryDir(repo), "records", `${sha}.json`),
        "utf8",
      ),
    ) as CandidateRecord;
    assert.equal(typeof rec.results[0]?.durationMs, "number");
    assert.equal((rec.results[0]?.durationMs ?? -1) >= 0, true);
    assert.equal(
      h.git(repo, ["rev-parse", "item/002-factory"]).trim(),
      branchBefore,
    );
    const merged = await h.runCli(repo, mergeArgs(sha));
    assert.equal(merged.status, 0, merged.stderr);
    assert.equal(
      readFileSync(path.join(repo, "feature.txt"), "utf8"),
      "feature\n",
    );
    assert.match(
      readFileSync(path.join(repo, "backlog", "002-item.md"), "utf8"),
      /^state: merged$/m,
    );
    const again = await h.runCli(repo, mergeArgs(sha));
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /already merged/);
  });

  test("config on main cannot be overridden and bootstrap detects changed gate config", async () => {
    const repo = h.initRepo([FAIL]);
    h.makeBranch(repo);
    const cfg = path.join(h.tempDir("cfg-"), "gates.json");
    writeFileSync(
      cfg,
      `${JSON.stringify({ gates: [PASS], artifacts: [], providers: TEST_PROVIDERS })}\n`,
    );
    const refused = await h.runCli(repo, [
      "candidate",
      "item/002-factory",
      "--builder",
      "grok-4.7",
      "--item",
      "2",
      "--config",
      cfg,
    ]);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /--config is refused/);

    const bare = h.initRepo();
    h.git(bare, ["rm", "tools/factory/gates.json"]);
    h.git(bare, ["commit", "-m", "drop gates"]);
    h.makeBranch(bare);
    const missing = await h.runCli(bare, [
      "candidate",
      "item/002-factory",
      "--builder",
      "grok-4.7",
      "--item",
      "2",
    ]);
    assert.match(missing.stderr, /pass --config/);
    const boot = await h.runCli(bare, [
      "candidate",
      "item/002-factory",
      "--builder",
      "grok-4.7",
      "--item",
      "2",
      "--config",
      cfg,
    ]);
    assert.equal(boot.status, 0, boot.stderr);
    const sha = candidateSha(boot.stdout);

    // Gate command changed in config after candidate (main did not move).
    const changedGatesCfg = path.join(h.tempDir("cfg-"), "gates2.json");
    writeFileSync(
      changedGatesCfg,
      `${JSON.stringify({ gates: ["true"], artifacts: [], providers: TEST_PROVIDERS })}\n`,
    );
    const staleGates = await h.runCli(
      bare,
      mergeArgs(sha, "claude-sonnet-5.6", ["--config", changedGatesCfg]),
    );
    assert.notEqual(staleGates.status, 0);
    assert.match(staleGates.stderr, /gate config changed/);

    // Configured extra gateFiles changed after candidate (gates command identical).
    const changedFilesCfg = path.join(h.tempDir("cfg-"), "gates3.json");
    writeFileSync(
      changedFilesCfg,
      `${JSON.stringify({
        gates: [PASS],
        artifacts: [],
        providers: TEST_PROVIDERS,
        gateFiles: ["extra/check.ts"],
      })}\n`,
    );
    const staleFiles = await h.runCli(
      bare,
      mergeArgs(sha, "claude-sonnet-5.6", ["--config", changedFilesCfg]),
    );
    assert.notEqual(staleFiles.status, 0);
    assert.match(staleFiles.stderr, /gate config changed/);
  });

  test("providers come from config, refuse unknown builder/verifier and ambiguous models", async () => {
    const repo = h.initRepo([PASS], "factory-prov-", {
      providers: {
        alpha: ["nova", "shared*"],
        beta: ["quasar", "shared-model*"],
        google: ["gemini"],
      },
    });
    h.makeBranch(repo);

    // Unknown builder model must be refused by candidate.
    const badBuilder = await h.runCli(repo, [
      "candidate",
      "item/002-factory",
      "--builder",
      "grok-4.7",
      "--item",
      "2",
    ]);
    assert.notEqual(badBuilder.status, 0);
    assert.match(badBuilder.stderr, /unknown model/);

    // Ambiguous builder model matching two providers must be refused.
    const ambigBuilder = await h.runCli(repo, [
      "candidate",
      "item/002-factory",
      "--builder",
      "shared-model-1",
      "--item",
      "2",
    ]);
    assert.notEqual(ambigBuilder.status, 0);
    assert.match(ambigBuilder.stderr, /matches multiple providers/);

    // Custom provider + Gemini work strictly from config.
    const sha = await h.prepareCandidate(repo, "nova-2");
    const ambigVerifier = await h.runCli(
      repo,
      mergeArgs(sha, "shared-model-9"),
    );
    assert.notEqual(ambigVerifier.status, 0);
    assert.match(ambigVerifier.stderr, /matches multiple providers/);

    const ok = await h.runCli(repo, mergeArgs(sha, "gemini-4-neon"));
    assert.equal(ok.status, 0, ok.stderr);
  });

  test("gate file changes are refused unless allowed, including renames and nested package.json", async () => {
    const repo = h.initRepo([PASS], "factory-gate-", {
      gateFiles: ["e2e/require-run.ts"],
    });
    h.git(repo, ["checkout", "-b", "gates"]);
    writeFileSync(
      path.join(repo, "package.json"),
      `${JSON.stringify({ scripts: { "check:full": "true" }, devDependencies: {} })}\n`,
    );
    h.git(repo, ["add", "package.json"]);
    h.git(repo, ["commit", "-m", "weaken scripts"]);
    h.git(repo, ["checkout", "main"]);
    const refused = await h.runCli(repo, [
      "candidate",
      "gates",
      "--builder",
      "grok-4.7",
      "--item",
      "2",
    ]);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /gate files/);
    const allowed = await h.runCli(repo, [
      "candidate",
      "gates",
      "--builder",
      "grok-4.7",
      "--item",
      "2",
      "--allow-gate-changes",
    ]);
    assert.equal(allowed.status, 0, allowed.stderr);
    assert.match(allowed.stdout, /gate files: package\.json/);
    const sha = candidateSha(allowed.stdout);
    const record = JSON.parse(
      readFileSync(
        path.join(factoryDir(repo), "records", `${sha}.json`),
        "utf8",
      ),
    ) as { gateFiles: string[] };
    assert.deepEqual(record.gateFiles, ["package.json"]);
    const merged = await h.runCli(repo, mergeArgs(sha));
    assert.equal(merged.status, 0, merged.stderr);
    assert.match(
      h.git(repo, ["log", "-1", "--format=%B", "main"]),
      /Factory-Gate-Files: package\.json/,
    );

    const renamed = h.initRepo();
    h.git(renamed, ["checkout", "-b", "rename"]);
    h.git(renamed, ["mv", "tools/factory/gates.json", "gates.json"]);
    h.git(renamed, ["commit", "-m", "move gates"]);
    h.git(renamed, ["checkout", "main"]);
    const moved = await h.runCli(renamed, [
      "candidate",
      "rename",
      "--builder",
      "grok-4.7",
      "--item",
      "2",
    ]);
    assert.notEqual(moved.status, 0);
    assert.match(moved.stderr, /tools\/factory together|gate files/);
  });

  test("regenerate is gone and rebase does not move the source branch", async () => {
    const repo = h.initRepo();
    h.git(repo, ["config", "rebase.updateRefs", "true"]);
    h.makeBranch(repo);
    const before = h.git(repo, ["rev-parse", "item/002-factory"]).trim();
    h.commitFile(repo, "main.txt", "main\n", "move main");
    const result = await h.runCli(repo, [
      "candidate",
      "item/002-factory",
      "--builder",
      "grok-4.7",
      "--item",
      "2",
    ]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(h.git(repo, ["rev-parse", "item/002-factory"]).trim(), before);
    assert.equal(h.git(repo, ["rev-parse", "main"]).trim() !== before, true);
    assert.equal(existsSync(path.join(repo, "generated.txt")), false);
  });

  test("failed gates, record invalidation, and builder memory", async () => {
    const repo = h.initRepo([FAIL]);
    h.makeBranch(repo);
    const failed = await h.runCli(repo, [
      "candidate",
      "item/002-factory",
      "--builder",
      "grok-4.7",
      "--item",
      "2",
    ]);
    assert.notEqual(failed.status, 0);
    assert.match(failed.stderr, /gate failed/);

    const two = h.initRepo([PASS, FAIL]);
    h.makeBranch(two);
    const second = await h.runCli(two, [
      "candidate",
      "item/002-factory",
      "--builder",
      "grok-4.7",
      "--item",
      "2",
    ]);
    assert.notEqual(second.status, 0);

    const pass = h.initRepo(['[ -z "${FAIL_GATE:-}" ]']);
    h.makeBranch(pass);
    const rebuilt = await h.runCli(pass, [
      "candidate",
      "item/002-factory",
      "--builder",
      "grok-4.7",
      "--item",
      "2",
    ]);
    assert.equal(rebuilt.status, 0, rebuilt.stderr);
    const rebuiltSha = candidateSha(rebuilt.stdout);
    const failedAgain = await h.runCli(
      pass,
      ["candidate", "item/002-factory", "--builder", "grok-4.7", "--item", "2"],
      { FAIL_GATE: "1" },
    );
    assert.notEqual(failedAgain.status, 0);
    assert.equal(
      existsSync(path.join(factoryDir(pass), "records", `${rebuiltSha}.json`)),
      false,
    );
    const other = await h.runCli(pass, [
      "candidate",
      "item/002-factory",
      "--builder",
      "gpt-6.3",
      "--item",
      "2",
    ]);
    assert.notEqual(other.status, 0);
    assert.match(other.stderr, /already recorded/);
  });

  test("gate must leave HEAD, detachment, tracked files, and untracked files alone", async () => {
    const [head, branch, dirty, untracked] = await Promise.all([
      (async () => {
        const moved = h.initRepo(["git commit --allow-empty -m moved"]);
        h.makeBranch(moved);
        return h.runCli(moved, [
          "candidate",
          "item/002-factory",
          "--builder",
          "grok-4.7",
          "--item",
          "2",
        ]);
      })(),
      (async () => {
        const attached = h.initRepo(["git checkout -b attached"]);
        h.makeBranch(attached);
        return h.runCli(attached, [
          "candidate",
          "item/002-factory",
          "--builder",
          "grok-4.7",
          "--item",
          "2",
        ]);
      })(),
      (async () => {
        const edited = h.initRepo(["printf 'edited\\n' > README.md"]);
        h.makeBranch(edited);
        return h.runCli(edited, [
          "candidate",
          "item/002-factory",
          "--builder",
          "grok-4.7",
          "--item",
          "2",
        ]);
      })(),
      (async () => {
        const left = h.initRepo(["printf 'junk\\n' > leftover.txt"]);
        h.makeBranch(left);
        return h.runCli(left, [
          "candidate",
          "item/002-factory",
          "--builder",
          "grok-4.7",
          "--item",
          "2",
        ]);
      })(),
    ]);
    assert.notEqual(head.status, 0);
    assert.match(head.stderr, /moved HEAD/);
    assert.notEqual(branch.status, 0);
    assert.match(branch.stderr, /attached to a branch/);
    assert.notEqual(dirty.status, 0);
    assert.match(dirty.stderr, /changed tracked files/);
    assert.notEqual(untracked.status, 0);
    assert.match(untracked.stderr, /untracked files: leftover\.txt/);
  });

  test("candidate requires a local branch ahead of main", async () => {
    const repo = h.initRepo();
    h.makeBranch(repo);
    h.git(repo, ["tag", "same", "main"]);
    for (const name of ["HEAD", "same", "main", "missing"]) {
      const result = await h.runCli(repo, [
        "candidate",
        name,
        "--builder",
        "grok-4.7",
        "--item",
        "2",
      ]);
      assert.notEqual(result.status, 0, name);
    }
    h.git(repo, ["branch", "empty", "main"]);
    const empty = await h.runCli(repo, [
      "candidate",
      "empty",
      "--builder",
      "grok-4.7",
      "--item",
      "2",
    ]);
    assert.match(empty.stderr, /no commit beyond main/);
  });

  test("merge refuses wrong sha, provider, inactive item, backlog touch, dependency and dirty cases", async () => {
    await Promise.all([
      (async () => {
        const repo = h.initRepo();
        h.makeBranch(repo);
        const sha = await h.prepareCandidate(repo);
        assert.match(
          (await h.runCli(repo, mergeArgs(sha.slice(0, 12)))).stderr,
          /40-character/,
        );
        assert.notEqual(
          (
            await h.runCli(
              repo,
              mergeArgs(h.git(repo, ["rev-parse", "main"]).trim()),
            )
          ).status,
          0,
        );
        assert.match(
          (await h.runCli(repo, mergeArgs(sha, "grok-4.7"))).stderr,
          /same provider/,
        );
        assert.match(
          (await h.runCli(repo, mergeArgs(sha, "octopus"))).stderr,
          /unknown model/,
        );
        assert.match(
          (await h.runCli(repo, mergeArgs(sha, "not-a-gpt"))).stderr,
          /unknown model/,
        );
        // Without a reviewer it goes in on its gates, and says so.
        const alone = await h.runCli(repo, mergeArgs(sha, "none"));
        assert.equal(alone.status, 0, alone.stderr);
        assert.match(
          h.git(repo, ["log", "-1", "--format=%B", "main"]),
          /^Factory-Verifier: none$/m,
        );
      })(),
      (async () => {
        const other = h.initRepo();
        h.makeBranch(other);
        const gemini = await h.prepareCandidate(other, "gemini-4");
        assert.equal(
          (await h.runCli(other, mergeArgs(gemini, "composer-2.5"))).status,
          0,
        );
      })(),
      (async () => {
        // Inactive item must be refused.
        const inactive = h.initRepo();
        h.writeItem(inactive, 2, "ready");
        h.git(inactive, ["add", "backlog"]);
        h.git(inactive, ["commit", "-m", "mark ready"]);
        h.makeBranch(inactive);
        const inactiveSha = await h.prepareCandidate(inactive);
        const notActive = await h.runCli(inactive, mergeArgs(inactiveSha));
        assert.notEqual(notActive.status, 0);
        assert.match(notActive.stderr, /not active/);
      })(),
      (async () => {
        // Candidate touching backlog/ must be refused.
        const touchesBacklog = h.initRepo();
        h.git(touchesBacklog, ["checkout", "-b", "item/002-factory"]);
        h.commitFile(
          touchesBacklog,
          "backlog/extra.md",
          "hi\n",
          "touch backlog",
        );
        h.git(touchesBacklog, ["checkout", "main"]);
        const blSha = await h.prepareCandidate(touchesBacklog);
        const blRefused = await h.runCli(touchesBacklog, mergeArgs(blSha));
        assert.notEqual(blRefused.status, 0);
        assert.match(blRefused.stderr, /candidate touches backlog\//);
      })(),
      (async () => {
        const dep = h.initRepo();
        h.writeItem(dep, 2, "active", "[9]");
        h.writeItem(dep, 9, "ready");
        h.git(dep, ["add", "backlog"]);
        h.git(dep, ["commit", "-m", "dep"]);
        h.makeBranch(dep);
        const depSha = await h.prepareCandidate(dep);
        assert.match(
          (await h.runCli(dep, mergeArgs(depSha))).stderr,
          /unmerged 9/,
        );
      })(),
      (async () => {
        const dirty = h.initRepo();
        h.makeBranch(dirty);
        const dirtySha = await h.prepareCandidate(dirty);
        h.git(dirty, ["config", "status.showUntrackedFiles", "no"]);
        writeFileSync(path.join(dirty, "scratch.txt"), "dirt\n");
        assert.match(
          (await h.runCli(dirty, mergeArgs(dirtySha))).stderr,
          /dirty/,
        );
        rmSync(path.join(dirty, "scratch.txt"));
        writeFileSync(path.join(dirty, "README.md"), "changed\n");
        assert.match(
          (await h.runCli(dirty, mergeArgs(dirtySha))).stderr,
          /tracked/,
        );
      })(),
      (async () => {
        const item = h.initRepo();
        h.makeBranch(item);
        const itemSha = await h.prepareCandidate(item);
        const mismatch = await h.runCli(item, [
          "merge",
          itemSha,
          "--item",
          "1",
          "--verifier",
          "claude-sonnet-5.6",
        ]);
        assert.match(mismatch.stderr, /gate record is for item 2/);
      })(),
    ]);
  });

  test("bookkeeping, stale base, and git lock file", async () => {
    const repo = h.initRepo();
    h.makeBranch(repo);
    const sha = await h.prepareCandidate(repo);
    h.commitFile(repo, "backlog/note.md", "note\n", "backlog");
    assert.equal((await h.runCli(repo, mergeArgs(sha))).status, 0);

    const stale = h.initRepo();
    h.makeBranch(stale);
    const staleSha = await h.prepareCandidate(stale);
    h.commitFile(stale, "other.txt", "x\n", "move");
    assert.match(
      (await h.runCli(stale, mergeArgs(staleSha))).stderr,
      /stale base/,
    );
    h.commitFile(stale, " backlog/hidden", "no\n", "space");
    assert.match(
      (await h.runCli(stale, mergeArgs(staleSha))).stderr,
      /stale base/,
    );

    const locked = h.initRepo();
    h.makeBranch(locked);
    const lockedSha = await h.prepareCandidate(locked);
    writeFileSync(path.join(locked, ".git", "index.lock"), "lock\n");
    assert.match(
      (await h.runCli(locked, mergeArgs(lockedSha))).stderr,
      /git lock file exists/,
    );
    assert.equal(existsSync(path.join(locked, ".git", "index.lock")), true);
  });

  test("already merged requires the item file", async () => {
    const repo = h.initRepo();
    h.makeBranch(repo);
    const sha = await h.prepareCandidate(repo);
    assert.equal((await h.runCli(repo, mergeArgs(sha))).status, 0);
    const item = path.join(repo, "backlog", "002-item.md");
    writeFileSync(
      item,
      readFileSync(item, "utf8").replace("state: merged", "state: active"),
    );
    h.git(repo, ["add", "backlog/002-item.md"]);
    h.git(repo, ["commit", "-m", "reopen"]);
    const refused = await h.runCli(repo, mergeArgs(sha));
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /item file is active/);
  });

  test("record sha and exit codes are checked", async () => {
    const repo = h.initRepo();
    h.makeBranch(repo);
    const sha = await h.prepareCandidate(repo);
    const file = path.join(factoryDir(repo), "records", `${sha}.json`);
    const record = JSON.parse(readFileSync(file, "utf8")) as {
      commit: string;
      results: { exitCode: number }[];
    };
    record.commit = "0".repeat(40);
    writeFileSync(file, `${JSON.stringify(record)}\n`);
    assert.match(
      (await h.runCli(repo, mergeArgs(sha))).stderr,
      /sha does not match/,
    );
    record.commit = sha;
    record.results[0]!.exitCode = 1;
    writeFileSync(file, `${JSON.stringify(record)}\n`);
    assert.match(
      (await h.runCli(repo, mergeArgs(sha))).stderr,
      /does not cover gate/,
    );
  });

  test("two merges at once and a killed merge rerun", async () => {
    const repo = h.initRepo();
    h.makeBranch(repo);
    const sha = await h.prepareCandidate(repo);
    const first = h.spawnCli(repo, mergeArgs(sha));
    const second = h.spawnCli(repo, mergeArgs(sha));
    const [a, b] = await Promise.all([waitExit(first), waitExit(second)]);
    assert.equal(a.code === 0 || b.code === 0, true);
    assert.equal((await h.runCli(repo, mergeArgs(sha))).status, 0);
    const merges = h
      .git(repo, ["log", "--format=%s", "main"])
      .trim()
      .split("\n")
      .filter((line) => line === "Merge item 2");
    assert.equal(merges.length, 1);
  });

  test("SIGINT kills the gate process group", async () => {
    const repo = h.initRepo([
      '(cd / && exec sleep 30) & pid=$!; printf "%s\\n" "$pid" > "$GATE_PID.tmp" && mv "$GATE_PID.tmp" "$GATE_PID"; wait',
    ]);
    h.makeBranch(repo);
    const pidFile = path.join(repo, ".git", "gate.pid");
    const child = h.spawnCli(
      repo,
      ["candidate", "item/002-factory", "--builder", "grok-4.7", "--item", "2"],
      { GATE_PID: pidFile },
    );
    await waitUntil(() => existsSync(pidFile), "gate pid");
    const gatePid = Number(readFileSync(pidFile, "utf8").trim());
    assert.ok(child.pid);
    process.kill(child.pid, "SIGINT");
    await waitExit(child);
    await waitUntil(() => {
      try {
        process.kill(gatePid, 0);
        return false;
      } catch {
        return true;
      }
    }, "gate process exit");
  });

  test("SIGKILL cleanup stops leftover gate processes", async () => {
    const repo = h.initRepo([
      'setsid sleep 30 </dev/null >/dev/null 2>&1 & pid=$!; printf "%s\\n" "$pid" > "$GATE_PID.tmp" && mv "$GATE_PID.tmp" "$GATE_PID"; sleep 30',
    ]);
    h.makeBranch(repo);
    const pidFile = path.join(repo, ".git", "gate.pid");
    const child = h.spawnCli(
      repo,
      ["candidate", "item/002-factory", "--builder", "grok-4.7", "--item", "2"],
      { GATE_PID: pidFile },
    );
    await waitUntil(() => existsSync(pidFile), "gate pid");
    const gatePid = Number(readFileSync(pidFile, "utf8").trim());
    assert.ok(child.pid);
    process.kill(child.pid, "SIGKILL");
    await waitExit(child);
    h.writeConfig(repo, { gates: [PASS] });
    h.git(repo, ["add", "tools/factory/gates.json"]);
    h.git(repo, ["commit", "-m", "pass"]);
    const next = await h.runCli(repo, [
      "candidate",
      "item/002-factory",
      "--builder",
      "grok-4.7",
      "--item",
      "2",
    ]);
    assert.equal(next.status, 0, next.stderr);
    await waitUntil(() => {
      try {
        process.kill(gatePid, 0);
        return false;
      } catch {
        return true;
      }
    }, "leftover gate exit");
  });

  test("ignored file, ignored folder-blocker, ignored broken symlink, mixed changes, and rebase conflict", async () => {
    // 1. Direct ignored file overwrite.
    const repo = h.initRepo();
    h.git(repo, ["checkout", "-b", "item/002-factory"]);
    writeFileSync(path.join(repo, "ignored.txt"), "tracked\n");
    h.git(repo, ["add", "-f", "ignored.txt"]);
    h.git(repo, ["commit", "-m", "track ignored"]);
    h.git(repo, ["checkout", "main"]);
    const sha = await h.prepareCandidate(repo);
    writeFileSync(path.join(repo, "ignored.txt"), "local\n");
    const overwrite = await h.runCli(repo, mergeArgs(sha));
    assert.notEqual(overwrite.status, 0);
    assert.match(overwrite.stderr, /ignored file would be overwritten/);
    assert.equal(
      readFileSync(path.join(repo, "ignored.txt"), "utf8"),
      "local\n",
    );

    // 2. Ignored regular file sitting where an incoming folder must go.
    const folderRepo = h.initRepo();
    h.commitFile(
      folderRepo,
      ".gitignore",
      "ignored.txt\nincoming\n",
      "ignore incoming",
    );
    h.git(folderRepo, ["checkout", "-b", "item/002-factory"]);
    mkdirSync(path.join(folderRepo, "incoming", "nested"), { recursive: true });
    writeFileSync(
      path.join(folderRepo, "incoming", "nested", "a.txt"),
      "hello\n",
    );
    h.git(folderRepo, ["add", "-f", "incoming/nested/a.txt"]);
    h.git(folderRepo, ["commit", "-m", "add folder"]);
    h.git(folderRepo, ["checkout", "main"]);
    const folderSha = await h.prepareCandidate(folderRepo);
    writeFileSync(path.join(folderRepo, "incoming"), "precious\n");
    const folderRes = await h.runCli(folderRepo, mergeArgs(folderSha));
    assert.notEqual(folderRes.status, 0);
    assert.match(
      folderRes.stderr,
      /ignored file would be overwritten: incoming/,
    );
    assert.equal(
      readFileSync(path.join(folderRepo, "incoming"), "utf8"),
      "precious\n",
    );

    // 3. Ignored broken symlink (both direct path and blocking an incoming folder).
    const linkRepo = h.initRepo();
    h.commitFile(
      linkRepo,
      ".gitignore",
      "ignored.txt\ndirlink\n",
      "ignore dirlink",
    );
    h.git(linkRepo, ["checkout", "-b", "item/002-factory"]);
    writeFileSync(path.join(linkRepo, "ignored.txt"), "tracked\n");
    mkdirSync(path.join(linkRepo, "dirlink"), { recursive: true });
    writeFileSync(path.join(linkRepo, "dirlink", "file.txt"), "nested\n");
    h.git(linkRepo, ["add", "-f", "ignored.txt", "dirlink/file.txt"]);
    h.git(linkRepo, ["commit", "-m", "add files"]);
    h.git(linkRepo, ["checkout", "main"]);
    const linkSha = await h.prepareCandidate(linkRepo);

    symlinkSync(
      "/nonexistent/target-direct",
      path.join(linkRepo, "ignored.txt"),
    );
    const brokenDirect = await h.runCli(linkRepo, mergeArgs(linkSha));
    assert.notEqual(brokenDirect.status, 0);
    assert.match(
      brokenDirect.stderr,
      /ignored file would be overwritten: ignored\.txt/,
    );
    assert.equal(
      lstatSync(path.join(linkRepo, "ignored.txt")).isSymbolicLink(),
      true,
    );
    assert.equal(
      readlinkSync(path.join(linkRepo, "ignored.txt")),
      "/nonexistent/target-direct",
    );
    rmSync(path.join(linkRepo, "ignored.txt"));

    symlinkSync("/nonexistent/target-dir", path.join(linkRepo, "dirlink"));
    const brokenDir = await h.runCli(linkRepo, mergeArgs(linkSha));
    assert.notEqual(brokenDir.status, 0);
    assert.match(
      brokenDir.stderr,
      /ignored file would be overwritten: dirlink/,
    );
    assert.equal(
      lstatSync(path.join(linkRepo, "dirlink")).isSymbolicLink(),
      true,
    );
    assert.equal(
      readlinkSync(path.join(linkRepo, "dirlink")),
      "/nonexistent/target-dir",
    );

    // 4. Mixed tools/factory and outside changes.
    const mixed = h.initRepo();
    h.git(mixed, ["checkout", "-b", "mixed"]);
    mkdirSync(path.join(mixed, "tools", "factory"), { recursive: true });
    writeFileSync(path.join(mixed, "tools", "factory", "extra.txt"), "x\n");
    writeFileSync(path.join(mixed, "feature.txt"), "feature\n");
    h.git(mixed, ["add", "."]);
    h.git(mixed, ["commit", "-m", "mixed"]);
    h.git(mixed, ["checkout", "main"]);
    assert.match(
      (
        await h.runCli(mixed, [
          "candidate",
          "mixed",
          "--builder",
          "grok-4.7",
          "--item",
          "2",
        ])
      ).stderr,
      /tools\/factory together/,
    );

    // 5. Rebase conflict.
    const conflict = h.initRepo();
    h.makeBranch(conflict);
    h.commitFile(conflict, "feature.txt", "main\n", "main edit");
    h.git(conflict, ["checkout", "item/002-factory"]);
    h.commitFile(conflict, "feature.txt", "branch\n", "branch edit");
    h.git(conflict, ["checkout", "main"]);
    assert.match(
      (
        await h.runCli(conflict, [
          "candidate",
          "item/002-factory",
          "--builder",
          "grok-4.7",
          "--item",
          "2",
        ])
      ).stderr,
      /conflict/,
    );
  });

  test("every file that can weaken a gate is recognised, including nested package.json and configured gateFiles", () => {
    const repo = h.initRepo();
    const expected = [
      ".oxlintrc.json",
      ".prettierrc",
      "Dockerfile",
      "apps/web/package.json",
      "docker-compose.yaml",
      "docker-compose.yml",
      "e2e/require-run.ts",
      "packages/domain/package.json",
      "playwright.config.ts",
      "pnpm-workspace.yaml",
      "tools/factory/gates.json",
      "tools/release.sh",
      "tsconfig.json",
      "vitest.config.ts",
    ].sort();
    for (const file of [
      ".oxlintrc.json",
      ".prettierrc",
      "Dockerfile",
      "docker-compose.yaml",
      "docker-compose.yml",
      "e2e/require-run.ts",
      "playwright.config.ts",
      "pnpm-workspace.yaml",
      "tools/factory/gates.json",
      "tools/release.sh",
      "tsconfig.json",
      "vitest.config.ts",
      "apps/web/src/main.tsx",
      "tools/factory/x.ts",
    ]) {
      h.commitFile(repo, file, "{}\n", file);
    }
    // Nested package.json with scripts or devDependencies must be flagged.
    h.commitFile(
      repo,
      "apps/web/package.json",
      `${JSON.stringify({ name: "web", scripts: { test: "true" } })}\n`,
      "web pkg scripts",
    );
    h.commitFile(
      repo,
      "packages/domain/package.json",
      `${JSON.stringify({ name: "domain", devDependencies: { vitest: "1.0.0" } })}\n`,
      "domain pkg devDeps",
    );
    // Nested package.json WITHOUT scripts or devDependencies must NOT be flagged.
    h.commitFile(
      repo,
      "packages/plain/package.json",
      `${JSON.stringify({ name: "plain", dependencies: { foo: "1.0.0" } })}\n`,
      "plain pkg",
    );
    const base = h.git(repo, ["rev-list", "--max-parents=0", "main"]).trim();
    assert.deepEqual(
      gateFilesChanged(repo, base, "main", ["e2e/require-run.ts"]),
      expected,
    );
    // Without e2e/require-run.ts in config, it is NOT hardcoded in tools/factory.
    assert.equal(
      gateFilesChanged(repo, base, "main", []).includes("e2e/require-run.ts"),
      false,
    );
  });

  test("merge batches backlog reads and index updates across many items", async () => {
    const repo = h.initRepo();
    for (let id = 3; id <= 40; id++) h.writeItem(repo, id, "ready");
    h.git(repo, ["add", "backlog"]);
    h.git(repo, ["commit", "-m", "40 items"]);
    h.makeBranch(repo);
    const sha = await h.prepareCandidate(repo);

    const wrap = h.tempDir("count-");
    const bin = h.installGitWrapper(wrap);
    const countFile = path.join(wrap, "count");
    writeFileSync(countFile, "0");
    const res = await h.runCli(repo, mergeArgs(sha), {
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      GIT_WRAP_COUNT: countFile,
    });
    assert.equal(res.status, 0, res.stderr);
    const calls = Number(readFileSync(countFile, "utf8").trim());
    assert.ok(
      calls > 0 && calls < 35,
      `expected batched git calls (< 35) for 40 items, got ${calls}`,
    );
  });
});

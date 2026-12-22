import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createRunDir, killProcessTree, newRunTag } from "./temp-run.ts";

export type Mutation = {
  file: string;
  line: number;
  col: number;
  start: number;
  end: number;
  replacement: string;
  label: string;
  snippet: string;
  mutatedSnippet: string;
};

type Ast = { type: string; start: number; end: number; [k: string]: unknown };
type Outcome = { ok: boolean; timedOut: boolean; oom: boolean; output: string };
type Item = { file: string; source: string; mutant: Mutation; tests: string[] };

const req = createRequire(import.meta.url);
const vite = createRequire(req.resolve("vitest/package.json")).resolve("vite");
const { parseAst } = (await import(vite)) as {
  parseAst: (s: string, o?: { lang?: string }) => Ast;
};

const TS_WRAP = new Set(
  "TSAsExpression TSSatisfiesExpression TSNonNullExpression TSTypeAssertion".split(
    " ",
  ),
);
const GUARD = new Set(
  "ReturnStatement ThrowStatement ContinueStatement BreakStatement".split(" "),
);
const OOM_RE = /out of memory|allocation failed|ERR_MEMORY_ALLOCATION_FAILED/i;
const FLIP: Record<string, string> = {
  "===": "!==",
  "!==": "===",
  "==": "!=",
  "!=": "==",
  "&&": "||",
  "||": "&&",
  "+": "-",
  "-": "+",
  "+=": "-=",
  "-=": "+=",
  "&&=": "||=",
  "||=": "&&=",
};
const REL: Record<string, [string, string]> = {
  "<": ["<=", ">="],
  "<=": ["<", ">"],
  ">": [">=", "<="],
  ">=": [">", "<"],
};

const langFor = (f: string) =>
  f.endsWith(".tsx")
    ? "tsx"
    : f.endsWith(".jsx")
      ? "jsx"
      : /\.[cm]?ts$/.test(f)
        ? "ts"
        : "js";
const isStr = (n?: Ast) =>
  !!n &&
  (n.type === "TemplateLiteral" ||
    (n.type === "Literal" && typeof n.value === "string"));
const isSrc = (f: string) => /\.[cm]?[jt]sx?$/.test(f) && !f.endsWith(".d.ts");
const isTest = (f: string) =>
  /(^|\/)(test|tests|__tests__|__mocks__)\//.test(f) ||
  /\.(test|spec)\.[cm]?[jt]sx?$/.test(f);

function findOp(src: string, lo: number, hi: number, op: string): number {
  for (let i = lo; i < hi;) {
    if (src.startsWith("//", i)) {
      const n = src.indexOf("\n", i + 2);
      i = n < 0 ? hi : n + 1;
    } else if (src.startsWith("/*", i)) {
      const n = src.indexOf("*/", i + 2);
      i = n < 0 ? hi : n + 2;
    } else if (src.startsWith(op, i)) return i;
    else i++;
  }
  return -1;
}

export function findMutations(
  file: string,
  source: string,
  changed: Set<number> | null,
): Mutation[] {
  const ast = parseAst(source, { lang: langFor(file) });
  const starts = [0];
  for (let i = 0; i < source.length; i++)
    if (source[i] === "\n") starts.push(i + 1);
  const lines = source.split("\n");
  const out: Mutation[] = [];
  const seen = new Set<string>();

  const push = (s: number, e: number, rep: string, label: string) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (starts[m]! <= s) lo = m;
      else hi = m - 1;
    }
    const line = lo + 1;
    if ((changed && !changed.has(line)) || seen.has(`${s}:${e}:${rep}`)) return;
    seen.add(`${s}:${e}:${rep}`);
    const orig = lines[lo] ?? "";
    const l0 = starts[lo] ?? 0;
    const tail = e <= l0 + orig.length ? orig.slice(e - l0) : " ...";
    out.push({
      file,
      line,
      col: s - l0 + 1,
      start: s,
      end: e,
      replacement: rep,
      label,
      snippet: orig.trim(),
      mutatedSnippet: (orig.slice(0, s - l0) + rep + tail).trim(),
    });
  };

  const walk = (node: unknown, inSort: boolean): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach((x) => walk(x, inSort));
    const n = node as Ast;
    if (typeof n.type !== "string" || n.type === "ImportDeclaration") return;
    if (n.type === "ExportNamedDeclaration" && n.exportKind === "type") return;
    if (n.type.startsWith("TS"))
      return TS_WRAP.has(n.type) ? walk(n.expression, inSort) : undefined;

    if (
      n.type === "BinaryExpression" ||
      n.type === "LogicalExpression" ||
      n.type === "AssignmentExpression"
    ) {
      const op = String(n.operator);
      const l = n.left as Ast;
      const r = n.right as Ast;
      if (!((op === "+" || op === "+=") && (isStr(l) || isStr(r)))) {
        const at = findOp(source, l.end, r.start, op);
        if (at >= 0) {
          if (FLIP[op])
            push(at, at + op.length, FLIP[op], `flip ${op} to ${FLIP[op]}`);
          const rel = REL[op];
          if (rel) {
            if (!inSort)
              push(at, at + op.length, rel[0], `boundary ${op} to ${rel[0]}`);
            push(at, at + op.length, rel[1], `flip ${op} to ${rel[1]}`);
          }
        }
      }
    } else if (n.type === "UnaryExpression" && n.operator === "!") {
      push(n.start, n.start + 1, "", "remove negation !");
    } else if (n.type === "IfStatement") {
      const t = n.test as Ast;
      const c = n.consequent as Ast;
      const first = c.type === "BlockStatement" ? (c.body as Ast[])[0] : c;
      if (
        first &&
        GUARD.has(first.type) &&
        !(t.type === "Literal" && t.value === false)
      )
        push(t.start, t.end, "false", "disable guard: if (...) -> if (false)");
    } else if (n.type === "Literal") {
      if (typeof n.value === "boolean")
        push(
          n.start,
          n.end,
          String(!n.value),
          `flip ${n.value} to ${!n.value}`,
        );
      else if (
        typeof n.value === "number" &&
        Number.isInteger(n.value) &&
        n.value >= 0 &&
        n.value <= 100
      ) {
        const raw = source.slice(n.start, n.end);
        if (/^\d+$/.test(raw) && !(inSort && n.value === 0)) {
          const rep =
            n.value === 0 ? "1" : n.value === 1 ? "0" : String(n.value + 1);
          push(n.start, n.end, rep, `alter constant ${raw} to ${rep}`);
        }
      }
    }

    const callee = n.callee as Ast | undefined;
    if (
      n.type === "CallExpression" &&
      callee?.type === "MemberExpression" &&
      (callee.property as Ast)?.name === "sort"
    ) {
      walk(callee, inSort);
      return walk(n.arguments, true);
    }
    for (const [k, v] of Object.entries(n)) {
      if (k === "type" || k === "start" || k === "end") continue;
      if (n.type === "Property" && k === "key" && !n.computed) continue;
      if (n.type === "SwitchCase" && k === "test") continue;
      walk(v, inSort);
    }
  };
  walk(ast, false);
  return out;
}

export const applyMutation = (s: string, m: Mutation) =>
  s.slice(0, m.start) + m.replacement + s.slice(m.end);

export function parseDiffLines(diff: string): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  let file: string | null = null;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ b/")) {
      file = line.slice(6);
      if (!out.has(file)) out.set(file, new Set());
    } else if (line.startsWith("+++ /dev/null")) file = null;
    else if (file && line.startsWith("@@ ")) {
      const m = /\+(\d+)(?:,(\d+))? @@/.exec(line);
      if (m) {
        const s = Number(m[1]);
        const c = m[2] === undefined ? 1 : Number(m[2]);
        for (let i = 0; i < c; i++) out.get(file)!.add(s + i);
      }
    }
  }
  return out;
}

function git(cwd: string, args: string[]): string {
  const r = spawnSync("git", ["-c", "core.quotePath=false", ...args], {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(r.stderr?.trim() || "git failed");
  return r.stdout ?? "";
}

function extractTemp(repo: string, tarBuf: Buffer, parentDir: string): string {
  const tmp = fs.mkdtempSync(path.join(parentDir, "copy-"));
  if (spawnSync("tar", ["-x", "-C", tmp], { input: tarBuf }).status !== 0) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw new Error("tar extract failed");
  }
  const link = (rel: string) => {
    const src = path.join(repo, rel);
    const dst = path.join(tmp, rel);
    if (
      fs.existsSync(src) &&
      fs.existsSync(path.dirname(dst)) &&
      !fs.existsSync(dst)
    )
      fs.symlinkSync(src, dst, "dir");
  };
  link("node_modules");
  for (const p of ["apps", "packages"]) {
    const dir = path.join(repo, p);
    if (!fs.existsSync(dir)) continue;
    for (const e of fs.readdirSync(dir, { withFileTypes: true }))
      if (e.isDirectory()) link(path.join(p, e.name, "node_modules"));
  }
  return tmp;
}

function collectFiles(root: string, inputs: string[]): string[] {
  const found: string[] = [];
  const rec = (abs: string) => {
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name === ".git") continue;
      const next = path.join(abs, e.name);
      if (e.isDirectory()) rec(next);
      else found.push(path.relative(root, next).split(path.sep).join("/"));
    }
  };
  for (const raw of inputs) {
    const rel = raw.replace(/^\.\//, "").replace(/\/+$/, "");
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) throw new Error(`path not found: ${raw}`);
    if (fs.statSync(abs).isDirectory()) rec(abs);
    else found.push(rel);
  }
  return [...new Set(found)].sort();
}

type ActiveRun = {
  child: ChildProcess;
  unit: string | null;
  tag: string;
  runTmp: string;
};

function stopRun(run: ActiveRun): void {
  if (run.unit) {
    spawnSync(
      "systemctl",
      ["--user", "kill", "--kill-whom=all", "-s", "SIGKILL", run.unit],
      { stdio: "ignore" },
    );
    spawnSync("systemctl", ["--user", "stop", run.unit], { stdio: "ignore" });
    spawnSync("systemctl", ["--user", "reset-failed", run.unit], {
      stdio: "ignore",
    });
  }
  killProcessTree(run.child.pid, run.tag, "BB_MUTATE_TAG");
}

async function discoverRelated(
  root: string,
  files: string[],
): Promise<Map<string, string[]>> {
  const { createVitest } = await import("vitest/node");
  const vt = await createVitest("test", {
    root,
    watch: false,
    reporters: [],
    silent: true,
    related: [],
  });
  const map = new Map<string, string[]>();
  try {
    for (const f of files) {
      vt.config.related = [path.resolve(root, f)];
      const specs = await vt.getRelevantTestSpecifications();
      map.set(
        f,
        specs.map((s) =>
          path.relative(root, s.moduleId).split(path.sep).join("/"),
        ),
      );
    }
  } finally {
    await vt.close();
  }
  return map;
}

function interleave(groups: Item[][]): Item[] {
  const q: Item[] = [];
  for (let r = 0; ; r++) {
    let any = false;
    for (const g of groups)
      if (r < g.length) {
        q.push(g[r]!);
        any = true;
      }
    if (!any) break;
  }
  return q;
}

function loadOpts(repo: string) {
  const { values } = parseArgs({
    options: {
      base: { type: "string" },
      head: { type: "string", default: "HEAD" },
      include: { type: "string", multiple: true },
      exclude: { type: "string", multiple: true },
      files: { type: "string", multiple: true },
      timeout: { type: "string" },
      jobs: { type: "string" },
      "memory-mb": { type: "string", default: "1024" },
      "test-cmd": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(
      "usage: node tools/mutate.ts [--base <ref>] [--head <ref>] [--files <path,...>] [--include <dir>] [--exclude <glob>] [--timeout <sec>] [--jobs <n>] [--memory-mb <mb>] [--test-cmd <cmd>]",
    );
    process.exit(0);
  }
  const cfgPath = path.join(repo, "tools", "factory", "gates.json");
  const cfg = fs.existsSync(cfgPath)
    ? (
        JSON.parse(fs.readFileSync(cfgPath, "utf8")) as {
          mutation?: {
            include?: string[];
            exclude?: string[];
            timeoutSec?: number;
          };
        }
      ).mutation
    : undefined;
  const split = (xs?: string[]) =>
    (xs ?? []).flatMap((s) => s.split(",")).filter(Boolean);
  const num = (v: string | undefined, min: number, int: boolean, k: string) => {
    if (v === undefined) return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || (int && !Number.isInteger(n)))
      throw new Error(`bad --${k}`);
    return n;
  };
  const inc = split(values.include);
  const exc = split(values.exclude);
  return {
    base: values.base ?? null,
    head: values.head,
    include: inc.length ? inc : (cfg?.include ?? []),
    exclude: exc.length ? exc : (cfg?.exclude ?? []),
    files: split(values.files),
    timeoutSec:
      num(values.timeout, 0.1, false, "timeout") ?? cfg?.timeoutSec ?? 120,
    jobs:
      num(values.jobs, 1, true, "jobs") ??
      Math.min(4, Math.max(1, Math.floor(availableParallelism() / 2))),
    memMb: num(values["memory-mb"], 32, true, "memory-mb")!,
    testCmd: values["test-cmd"] ?? null,
  };
}

async function runCli(): Promise<void> {
  const repo = git(process.cwd(), ["rev-parse", "--show-toplevel"]).trim();
  const opts = loadOpts(repo);
  const sdArgs =
    "--user --scope -q -p MemorySwapMax=0 -p CollectMode=inactive-or-failed".split(
      " ",
    );
  const systemd =
    process.env.BB_MUTATE_NO_SYSTEMD !== "1" &&
    spawnSync("systemd-run", [...sdArgs, "-p", "MemoryMax=64M", "--", "true"])
      .status === 0;
  const head = git(repo, [
    "rev-parse",
    "--verify",
    `${opts.head}^{commit}`,
  ]).trim();
  const base = opts.files.length
    ? null
    : git(
        repo,
        opts.base
          ? ["rev-parse", "--verify", `${opts.base}^{commit}`]
          : ["merge-base", "main", head],
      ).trim();
  const tar = spawnSync("git", ["archive", "--format=tar", head], {
    cwd: repo,
    maxBuffer: 128 * 1024 * 1024,
  });
  if (tar.status !== 0) throw new Error("git archive failed");

  const startMs = Date.now();
  const deadline = startMs + opts.timeoutSec * 1000;
  const rem = () => deadline - Date.now();
  const mutateRun = createRunDir("mutate");
  const activeRuns = new Set<ActiveRun>();
  const alloc = () => extractTemp(repo, tar.stdout, mutateRun.dir);
  const cleanup = () => {
    for (const r of activeRuns) stopRun(r);
    activeRuns.clear();
    mutateRun.remove();
  };
  let interrupted = false;
  const onSig = (s: NodeJS.Signals) => {
    interrupted = true;
    cleanup();
    console.log(`\nStopped early: interrupted by ${s} (temp copy cleaned up).`);
    process.exit(s === "SIGINT" ? 130 : 143);
  };
  process.on("SIGINT", onSig);
  process.on("SIGTERM", onSig);

  const vitestBin = path.join(repo, "node_modules", ".bin", "vitest");
  const prevNode = process.env.NODE_OPTIONS
    ? `${process.env.NODE_OPTIONS} `
    : "";
  const heapOpt = `--max-old-space-size=${Math.max(96, opts.memMb - 128)}`;
  const runTests = (
    cwd: string,
    file: string,
    tests: string[],
    bail: boolean,
    ms: number,
  ): Promise<Outcome> => {
    const cmd = opts.testCmd ? "sh" : vitestBin;
    const args = opts.testCmd
      ? ["-c", opts.testCmd]
      : ["run", ...(bail ? ["--bail=1"] : []), ...tests];
    const tag = newRunTag("mutate");
    const unit = systemd ? `${tag}.scope` : null;
    const runTmp = fs.mkdtempSync(path.join(mutateRun.dir, "run-"));
    const [bin, argv]: [string, string[]] = unit
      ? [
          "systemd-run",
          [
            ...sdArgs,
            `--unit=${unit}`,
            "-p",
            `MemoryMax=${opts.memMb}M`,
            "--",
            cmd,
            ...args,
          ],
        ]
      : [
          "sh",
          [
            "-c",
            `ulimit -v ${opts.memMb * 1024} 2>/dev/null || true; exec "$@"`,
            "_",
            cmd,
            ...args,
          ],
        ];
    const env = {
      ...process.env,
      ...(opts.testCmd ? { MUTATE_FILE: file } : {}),
      BB_MUTATE_TAG: tag,
      BUDGET_BUDDY_RUN_TMP: runTmp,
      NODE_OPTIONS: `${prevNode}${heapOpt}`,
    };
    return new Promise((resolve) => {
      const c = spawn(bin, argv, {
        cwd,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
        env,
      });
      const active: ActiveRun = { child: c, unit, tag, runTmp };
      activeRuns.add(active);
      const chunks: Buffer[] = [];
      c.stdout?.on("data", (d: Buffer) => chunks.push(d));
      c.stderr?.on("data", (d: Buffer) => chunks.push(d));
      let timedOut = false;
      const t = setTimeout(
        () => {
          timedOut = true;
          stopRun(active);
        },
        Math.max(100, ms),
      );
      c.on("close", (code, sig) => {
        clearTimeout(t);
        activeRuns.delete(active);
        stopRun(active);
        fs.rmSync(runTmp, { recursive: true, force: true });
        const output = Buffer.concat(chunks).toString("utf8");
        const memKill =
          code === 137 ||
          code === 143 ||
          sig === "SIGKILL" ||
          sig === "SIGTERM" ||
          OOM_RE.test(output);
        resolve({
          ok: !sig && code === 0,
          timedOut,
          oom: !timedOut && memKill,
          output,
        });
      });
    });
  };

  let total = 0;
  let ran = 0;
  let killed = 0;
  let byTimeout = 0;
  let byMem = 0;
  let fileCount = 0;
  let stoppedEarly: string | null = null;
  const survived: Mutation[] = [];
  const skipped: string[] = [];

  try {
    const baseDir = alloc();
    const rawTargets: [string, Set<number> | null][] = [];
    if (opts.files.length) {
      console.log(
        `Mutation check: files (${opts.files.join(", ")}) at ${head.slice(0, 10)} (timeout: ${opts.timeoutSec}s, mem: ${opts.memMb}M/worker)`,
      );
      for (const f of collectFiles(baseDir, opts.files))
        rawTargets.push([f, null]);
    } else {
      console.log(
        `Mutation check: ${base!.slice(0, 10)}..${head.slice(0, 10)} (include: ${opts.include.join(", ") || "all"}, timeout: ${opts.timeoutSec}s, mem: ${opts.memMb}M/worker)`,
      );
      const diffArgs = ["diff", "-U0", "--no-renames", base!, head];
      if (opts.include.length) diffArgs.push("--", ...opts.include);
      for (const [f, lines] of [
        ...parseDiffLines(git(repo, diffArgs)).entries(),
      ].sort(([a], [b]) => a.localeCompare(b)))
        if (lines.size > 0) rawTargets.push([f, lines]);
    }

    const plans: { file: string; source: string; mutations: Mutation[] }[] = [];
    for (const [f, lines] of rawTargets) {
      if (!isSrc(f) || isTest(f)) skipped.push(`${f}: test or non-source file`);
      else if (opts.exclude.some((g) => path.posix.matchesGlob(f, g)))
        skipped.push(`${f}: excluded by config`);
      else if (fs.existsSync(path.join(baseDir, f))) {
        const source = fs.readFileSync(path.join(baseDir, f), "utf8");
        const mutations = findMutations(f, source, lines);
        if (!mutations.length)
          skipped.push(`${f}: no mutable constructs on target lines`);
        else plans.push({ file: f, source, mutations });
      }
    }
    if (!plans.length) {
      console.log(
        "No changed non-test source lines found in configured folders.",
      );
      skipped.forEach((s) => console.log(`skipped: ${s}`));
      return;
    }

    const related = opts.testCmd
      ? null
      : await discoverRelated(
          baseDir,
          plans.map((p) => p.file),
        );
    const allTests = related ? [...new Set([...related.values()].flat())] : [];
    const globalOk =
      related && allTests.length > 0
        ? (
            await runTests(
              baseDir,
              "",
              allTests,
              false,
              Math.min(rem(), 30_000),
            )
          ).ok
        : false;

    const groups: Item[][] = [];
    for (const p of plans) {
      const tests = related ? (related.get(p.file) ?? []) : [];
      if (related && !tests.length) {
        skipped.push(
          `${p.file}: no related tests (${p.mutations.length} mutants skipped)`,
        );
        continue;
      }
      if (!globalOk) {
        if (rem() <= 300) {
          stoppedEarly = `time limit reached (${opts.timeoutSec}s)`;
          break;
        }
        const r = await runTests(
          baseDir,
          p.file,
          tests,
          false,
          Math.min(rem(), 30_000),
        );
        if (!r.ok) {
          const why = /No test files found|no tests found/i.test(r.output)
            ? "no related tests"
            : r.oom
              ? `baseline tests ran out of memory (limit ${opts.memMb} MB, raise it with --memory-mb)`
              : "baseline tests failed";
          skipped.push(
            `${p.file}: ${why} (${p.mutations.length} mutants skipped)`,
          );
          continue;
        }
      }
      groups.push(
        p.mutations.map((mutant) => ({
          file: p.file,
          source: p.source,
          mutant,
          tests,
        })),
      );
    }

    fileCount = groups.length;
    const queue = interleave(groups);
    total = queue.length;

    if (!stoppedEarly && queue.length && !interrupted) {
      const dirs = [baseDir];
      for (let i = 1; i < Math.min(opts.jobs, queue.length); i++)
        dirs.push(alloc());
      let cursor = 0;
      await Promise.all(
        dirs.map(async (dir) => {
          while (!interrupted && !stoppedEarly) {
            if (rem() <= 300) {
              stoppedEarly = `time limit reached (${opts.timeoutSec}s)`;
              break;
            }
            const item = queue[cursor++];
            if (!item) break;
            const full = path.join(dir, item.file);
            fs.writeFileSync(full, applyMutation(item.source, item.mutant));
            let res: Outcome;
            try {
              res = await runTests(
                dir,
                item.file,
                item.tests,
                true,
                Math.min(rem(), 15_000),
              );
            } finally {
              fs.writeFileSync(full, item.source);
            }
            if (res.timedOut && rem() <= 200) {
              stoppedEarly = `time limit reached (${opts.timeoutSec}s)`;
              break;
            }
            ran++;
            if (res.oom) {
              killed++;
              byMem++;
            } else if (res.timedOut) {
              killed++;
              byTimeout++;
            } else if (!res.ok) killed++;
            else survived.push(item.mutant);
          }
        }),
      );
    }
  } finally {
    process.off("SIGINT", onSig);
    process.off("SIGTERM", onSig);
    cleanup();
  }

  survived.sort(
    (a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.col - b.col,
  );
  console.log("");
  if (!survived.length) console.log("Survived mutants (0): none.");
  else {
    console.log(`Survived mutants (${survived.length}):`);
    for (const m of survived)
      console.log(
        `  ${m.file}:${m.line}:${m.col}  [${m.label}]  ${m.snippet}  =>  ${m.mutatedSnippet}`,
      );
    console.log(
      "Note: some survivors may be harmless (equivalent code or defensive guards).",
    );
  }
  if (skipped.length) {
    console.log(`\nSkipped (${skipped.length}):`);
    skipped.forEach((s) => console.log(`  ${s}`));
  }
  if (stoppedEarly)
    console.log(
      `\nStopped early: ${stoppedEarly}; work was interleaved round-robin across ${fileCount} files (${Math.max(0, total - ran)} of ${total} mutants not run).`,
    );
  const sec = ((Date.now() - startMs) / 1000).toFixed(2);
  console.log(
    `\nSummary: ${ran}/${total} ran, ${killed} killed (${byTimeout} by timeout, ${byMem} by memory limit), ${survived.length} survived, elapsed ${sec}s.`,
  );
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  runCli().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  });
}

// Looks for what the factory and its gates leave behind, and for a slow or
// crowded machine. It only ever removes its own leftovers.
import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import {
  availableParallelism,
  freemem,
  homedir,
  loadavg,
  tmpdir,
} from "node:os";
import path from "node:path";
import { gatesCache, type CandidateRecord } from "./candidate.ts";
import { loadConfig, type FactoryConfig } from "./config.ts";
import { commonDir, gitRaw } from "./gitutil.ts";
import { processIds, stopUnit, usesDir } from "./run.ts";

const OLD_MS = 30 * 60 * 1000;
// An agent's own folder shows no process while the agent thinks or waits.
const AGENT_OLD_MS = 12 * 60 * 60 * 1000;
const GB = 1024 ** 3;

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function availableBytes(): number {
  try {
    const match = /^MemAvailable:\s+(\d+) kB/m.exec(
      readFileSync("/proc/meminfo", "utf8"),
    );
    if (match) return Number(match[1]) * 1024;
  } catch {
    // Not Linux.
  }
  return freemem();
}

function entries(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

// The newest change anywhere inside, stopping once it is known to be recent.
function newestChange(root: string, cutoff: number): number {
  const queue = [root];
  let newest = 0;
  for (let i = 0; i < queue.length && newest <= cutoff; i++) {
    try {
      const stat = lstatSync(queue[i]!);
      newest = Math.max(newest, stat.mtimeMs);
      if (stat.isDirectory())
        for (const name of readdirSync(queue[i]!))
          queue.push(path.join(queue[i]!, name));
    } catch {
      // Vanished.
    }
  }
  return newest;
}

function ownFolders(repo: string, config: FactoryConfig): string[] {
  const found = new Set<string>();
  const uid = process.getuid?.();
  const add = (dir: string, keep: (name: string) => boolean) => {
    for (const name of entries(dir)) {
      if (!keep(name)) continue;
      try {
        const full = path.join(realpathSync(dir), name);
        const stat = lstatSync(full);
        if (stat.isDirectory() && (uid == null || stat.uid === uid))
          found.add(full);
      } catch {
        // Vanished.
      }
    }
  };
  const prefixes = ["factory-", ...config.doctor.prefixes];
  for (const dir of [tmpdir(), ...config.doctor.dirs])
    add(dir, (name) => prefixes.some((prefix) => name.startsWith(prefix)));
  const caches = [
    gatesCache(repo),
    ...config.doctor.caches.map((dir) => path.resolve(homedir(), dir)),
  ];
  for (const dir of caches) add(dir, () => true);
  // Worktrees of candidates that are no longer running.
  add(path.join(commonDir(repo), "factory", "worktrees"), (name) => {
    const pid = /^candidate-(\d+)$/.exec(name)?.[1];
    return pid != null && !alive(Number(pid));
  });
  return [...found].sort();
}

function inUse(repo: string, dir: string): boolean {
  // A candidate's temporary folder is named for its process.
  if (path.dirname(dir) === gatesCache(repo)) {
    const pid = Number(path.basename(dir).split("-")[0]);
    if (pid > 0 && alive(pid)) return true;
  }
  return processIds().some((pid) => usesDir(pid, dir));
}

type Scope = { unit: string; pids: string; old: boolean; orphan: boolean };

function factoryScopes(): Scope[] {
  const list = spawnSync(
    "systemctl",
    [
      "--user",
      "list-units",
      "--type=scope",
      "--no-legend",
      "--plain",
      "factory-*.scope",
    ],
    { encoding: "utf8", timeout: 10_000 },
  );
  if (list.status !== 0) return [];
  return list.stdout.split("\n").flatMap((line) => {
    const unit = line.trim().split(/\s+/)[0] ?? "";
    // factory-<project>-<owner pid>-<start seconds>-<gate>.scope
    const match = /^factory-.*-(\d+)-(\d{9,})-\d+\.scope$/.exec(unit);
    if (!match) return [];
    const group = spawnSync(
      "systemctl",
      ["--user", "show", "-p", "ControlGroup", "--value", unit],
      { encoding: "utf8", timeout: 10_000 },
    ).stdout.trim();
    let pids = "";
    try {
      pids = readFileSync(`/sys/fs/cgroup${group}/cgroup.procs`, "utf8")
        .trim()
        .replace(/\n/g, " ");
    } catch {
      // Ended while we looked.
    }
    return [
      {
        unit,
        pids,
        old: Date.now() - Number(match[2]) * 1000 > OLD_MS,
        orphan: !alive(Number(match[1])),
      },
    ];
  });
}

function slowerGates(repo: string): string[] {
  const dir = path.join(commonDir(repo), "factory", "records");
  const records: { at: number; record: CandidateRecord }[] = [];
  for (const name of entries(dir)) {
    if (!name.endsWith(".json")) continue;
    try {
      const file = path.join(dir, name);
      const record = JSON.parse(readFileSync(file, "utf8")) as CandidateRecord;
      records.push({
        at: record.createdAt ?? statSync(file).mtimeMs,
        record,
      });
    } catch {
      // Not a record.
    }
  }
  const times = new Map<string, number[]>();
  for (const { record } of records.sort((a, b) => a.at - b.at))
    for (const result of record.results)
      times.set(result.command, [
        ...(times.get(result.command) ?? []),
        result.durationMs,
      ]);
  return [...times].flatMap(([command, all]) => {
    const last = all.at(-1) ?? 0;
    const before = all.slice(-6, -1).sort((a, b) => a - b);
    const median = before[Math.floor(before.length / 2)];
    // A second of slack, so that very short gates don't flap.
    if (median == null || last <= median * 1.25 || last - median < 1000)
      return [];
    return [
      `slower gate: ${command} took ${(last / 1000).toFixed(1)}s, usually ${(median / 1000).toFixed(1)}s`,
    ];
  });
}

export function runDoctor(args: {
  repo: string;
  configPath: string | null;
  clean: boolean;
}): boolean {
  const config = loadConfig(args.repo, args.configPath);
  let action = false;
  const act = (line: string) => {
    action = true;
    console.log(line);
  };

  const free = availableBytes() / GB;
  const memory = `memory: ${free.toFixed(1)} GB available`;
  if (free < config.doctor.minFreeGB)
    act(`${memory}, below ${config.doctor.minFreeGB} GB`);
  else console.log(memory);
  const load = loadavg()[0] ?? 0;
  const limit = config.doctor.maxLoad ?? availableParallelism();
  if (load > limit) act(`load: ${load.toFixed(1)}, above ${limit}`);
  else console.log(`load: ${load.toFixed(1)}`);

  // Scopes first: stopping one frees the folders its processes held.
  for (const scope of factoryScopes()) {
    const name = `scope: ${scope.unit} (processes ${scope.pids || "none"})`;
    if (!scope.orphan) console.log(`${name}, running`);
    else if (!scope.old) console.log(`${name}, left over, under 30 minutes`);
    else if (args.clean) {
      stopUnit(scope.unit);
      console.log(`stopped ${name}`);
    } else act(`${name}, left over`);
  }

  const agentCaches = config.doctor.caches.map((dir) =>
    path.resolve(homedir(), dir),
  );
  const readable = existsSync("/proc");
  for (const dir of ownFolders(args.repo, config)) {
    const cutoff =
      Date.now() -
      (agentCaches.includes(path.dirname(dir)) ? AGENT_OLD_MS : OLD_MS);
    if (!readable) {
      console.log(`folder: ${dir} (cannot tell whether it is in use)`);
    } else if (inUse(args.repo, dir)) console.log(`folder: ${dir}, in use`);
    else if (newestChange(dir, cutoff) > cutoff)
      console.log(`folder: ${dir}, recent`);
    else if (args.clean) {
      try {
        if (dir.startsWith(`${commonDir(args.repo)}${path.sep}`))
          gitRaw(args.repo, ["worktree", "remove", "--force", dir]);
        rmSync(dir, { recursive: true, force: true });
        console.log(`removed ${dir}`);
      } catch (err) {
        act(`could not remove ${dir}: ${(err as Error).message}`);
      }
    } else act(`folder: ${dir}, left over`);
  }

  for (const line of slowerGates(args.repo)) act(line);
  return !action;
}

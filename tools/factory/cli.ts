import { runCandidate } from "./candidate.ts";
import { runDoctor } from "./doctor.ts";
import { FactoryError, repoRoot } from "./gitutil.ts";
import { runHook, runSetup } from "./hook.ts";
import { classify, readWorkingItems, unmetDependencies } from "./items.ts";
import { runMerge } from "./merge.ts";
import { runRebase } from "./rebase.ts";

type Parsed = {
  command: string;
  positionals: string[];
  flags: Map<string, string>;
};

function usage(): string {
  return [
    "usage:",
    "  node tools/factory/cli.ts status",
    "  node tools/factory/cli.ts candidate <branch> --builder <model> --item <n> [--allow-gate-changes] [--full]",
    "  node tools/factory/cli.ts merge <commit> --item <n> --verifier <model|none> [--reviewed <commit>]",
    "  node tools/factory/cli.ts rebase <branch>",
    "  node tools/factory/cli.ts doctor [--clean]",
    "  node tools/factory/cli.ts setup",
  ].join("\n");
}

function parseArgs(argv: string[]): Parsed {
  const flags = new Map<string, string>();
  const positionals: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq > 0) {
        flags.set(arg.slice(2, eq), arg.slice(eq + 1));
        continue;
      }
      const key = arg.slice(2);
      if (["allow-gate-changes", "full", "clean"].includes(key)) {
        flags.set(key, "true");
        continue;
      }
      const value = argv[i + 1];
      if (!value || value.startsWith("--"))
        throw new FactoryError(`missing value for --${key}`);
      flags.set(key, value);
      i++;
      continue;
    }
    positionals.push(arg);
  }
  return { command: positionals.shift() ?? "", positionals, flags };
}

function requireFlag(flags: Map<string, string>, name: string): string {
  const value = flags.get(name);
  if (!value) throw new FactoryError(`missing --${name}\n${usage()}`);
  return value;
}

function requireItem(flags: Map<string, string>): number {
  const raw = requireFlag(flags, "item");
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1)
    throw new FactoryError(`bad --item ${raw}`);
  return id;
}

function runStatus(repo: string): void {
  const items = readWorkingItems(repo);
  const groups = {
    ready: [] as string[],
    active: [] as string[],
    blocked: [] as string[],
    parked: [] as string[],
    merged: [] as string[],
  };
  for (const item of items) {
    const bucket = classify(item, items);
    let line = `${item.id} ${item.title}`;
    if (bucket === "blocked") {
      const unmet = unmetDependencies(item, items);
      if (unmet.length > 0) line += ` needs ${unmet.join(", ")}`;
    }
    groups[bucket].push(line);
  }
  for (const name of [
    "ready",
    "active",
    "blocked",
    "parked",
    "merged",
  ] as const) {
    console.log(`# ${name}`);
    for (const line of groups[name]) console.log(line);
  }
}

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  const repo = repoRoot(process.cwd());
  const configPath = parsed.flags.get("config") ?? null;

  if (parsed.command === "status") {
    if (parsed.positionals.length > 0) throw new FactoryError(usage());
    runStatus(repo);
    return;
  }
  if (parsed.command === "candidate") {
    if (parsed.positionals.length !== 1) throw new FactoryError(usage());
    await runCandidate({
      repo,
      branch: parsed.positionals[0] ?? "",
      builder: requireFlag(parsed.flags, "builder"),
      item: requireItem(parsed.flags),
      configPath,
      allowGateChanges: parsed.flags.get("allow-gate-changes") === "true",
      full: parsed.flags.get("full") === "true",
    });
    return;
  }
  if (parsed.command === "merge") {
    if (parsed.positionals.length !== 1) throw new FactoryError(usage());
    runMerge({
      repo,
      commit: parsed.positionals[0] ?? "",
      item: requireItem(parsed.flags),
      verifier: requireFlag(parsed.flags, "verifier"),
      configPath,
      reviewed: parsed.flags.get("reviewed") ?? null,
    });
    return;
  }
  if (parsed.command === "rebase") {
    if (parsed.positionals.length !== 1) throw new FactoryError(usage());
    runRebase({ repo, branch: parsed.positionals[0] ?? "", configPath });
    return;
  }
  if (parsed.positionals.length > 0) throw new FactoryError(usage());
  if (parsed.command === "doctor") {
    const clean = parsed.flags.get("clean") === "true";
    if (!runDoctor({ repo, configPath, clean })) process.exitCode = 1;
    return;
  }
  if (parsed.command === "setup") {
    runSetup(repo);
    return;
  }
  if (parsed.command === "hook") {
    runHook({ repo, configPath });
    return;
  }
  throw new FactoryError(usage());
}

main().catch((err: unknown) => {
  if (err instanceof FactoryError) {
    console.error(err.message);
    process.exit(1);
  }
  console.error(
    err instanceof Error ? (err.stack ?? err.message) : String(err),
  );
  process.exit(1);
});

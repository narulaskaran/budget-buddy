import { defaultConfigPath } from "./config.ts";
import { runCandidate } from "./candidate.ts";
import { FactoryError, repoRoot } from "./gitutil.ts";
import { classify, readWorkingItems, unmetDependencies } from "./items.ts";
import { runMerge } from "./merge.ts";

type Parsed = {
  command: string;
  positionals: string[];
  flags: Map<string, string>;
};

function usage(): string {
  return [
    "usage:",
    "  node tools/factory/cli.ts status [--config <file>]",
    "  node tools/factory/cli.ts candidate <branch> --builder <model> --item <n> [--config <file>]",
    "  node tools/factory/cli.ts merge <commit> --item <n> --verifier <model> [--config <file>]",
  ].join("\n");
}

function parseArgs(argv: string[]): Parsed {
  const flags = new Map<string, string>();
  const positionals: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq > 0) {
        flags.set(arg.slice(2, eq), arg.slice(eq + 1));
        continue;
      }
      const key = arg.slice(2);
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) {
        throw new FactoryError(`missing value for --${key}`);
      }
      flags.set(key, value);
      i++;
      continue;
    }
    positionals.push(arg);
  }
  const command = positionals.shift() ?? "";
  return { command, positionals, flags };
}

function requireFlag(flags: Map<string, string>, name: string): string {
  const value = flags.get(name);
  if (!value) throw new FactoryError(`missing --${name}\n${usage()}`);
  return value;
}

function requireItem(flags: Map<string, string>): number {
  const raw = requireFlag(flags, "item");
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1) throw new FactoryError(`bad --item ${raw}`);
  return id;
}

function configPath(flags: Map<string, string>): string {
  return flags.get("config") ?? process.env.FACTORY_CONFIG ?? defaultConfigPath();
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
  for (const name of ["ready", "active", "blocked", "parked", "merged"] as const) {
    console.log(`# ${name}`);
    for (const line of groups[name]) console.log(line);
  }
}

function main(): void {
  const parsed = parseArgs(process.argv.slice(2));
  const repo = repoRoot(process.cwd());

  if (parsed.command === "status") {
    if (parsed.positionals.length > 0) throw new FactoryError(usage());
    runStatus(repo);
    return;
  }

  if (parsed.command === "candidate") {
    if (parsed.positionals.length !== 1) throw new FactoryError(usage());
    runCandidate({
      repo,
      branch: parsed.positionals[0],
      builder: requireFlag(parsed.flags, "builder"),
      item: requireItem(parsed.flags),
      configPath: configPath(parsed.flags),
    });
    return;
  }

  if (parsed.command === "merge") {
    if (parsed.positionals.length !== 1) throw new FactoryError(usage());
    runMerge({
      repo,
      commit: parsed.positionals[0],
      item: requireItem(parsed.flags),
      verifier: requireFlag(parsed.flags, "verifier"),
      configPath: configPath(parsed.flags),
    });
    return;
  }

  throw new FactoryError(usage());
}

try {
  main();
} catch (err) {
  if (err instanceof FactoryError) {
    console.error(err.message);
    process.exit(1);
  }
  console.error(err instanceof Error ? err.stack ?? err.message : String(err));
  process.exit(1);
}

import { readFileSync } from "node:fs";
import { FactoryError, gitRaw } from "./gitutil.ts";

export type ProviderMap = Record<string, string[]>;

// A gate is a command that always runs, or one that runs when a changed file
// matches `paths`, with an optional cheaper gate in its place when none does.
export type Gate = string | { run: string; paths: string[]; otherwise?: Gate };

export type FactoryConfig = {
  gates: Gate[];
  artifacts: string[];
  providers: ProviderMap;
  gateFiles: string[];
  // Paths that no gate needs to name. Any other unnamed path runs everything.
  known: string[];
  memory: string;
  timeoutSec: number;
  mainPaths: string[];
  rebase: { join: string[]; regenerate: string[]; command: string | null };
  doctor: {
    prefixes: string[];
    dirs: string[];
    caches: string[];
    minFreeGB: number;
    maxLoad: number | null;
  };
};

function stringList(
  value: unknown,
  label: string,
  allowEmpty: boolean,
): string[] {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) {
    throw new FactoryError(
      `config ${label} must be a ${allowEmpty ? "" : "non-empty "}list of strings`,
    );
  }
  for (const item of value) {
    if (typeof item !== "string" || item.trim() === "") {
      throw new FactoryError(
        `config ${label} entries must be non-empty strings`,
      );
    }
  }
  return value as string[];
}

function parseProviders(value: unknown): ProviderMap {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new FactoryError(
      "config providers must map provider names to model patterns",
    );
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0) {
    throw new FactoryError(
      "config providers must define at least one provider",
    );
  }
  const providers: ProviderMap = {};
  for (const [name, patterns] of entries) {
    const key = name.trim();
    if (!key) throw new FactoryError("config provider name must be non-empty");
    providers[key] = stringList(patterns, `providers.${key}`, false);
  }
  return providers;
}

export function parseConfig(text: string, source: string): FactoryConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new FactoryError(
      `cannot read config ${source}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new FactoryError(`config ${source} must be a JSON object`);
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.gates) || obj.gates.length === 0)
    throw new FactoryError("config gates must be a non-empty list");
  const list = (value: unknown, label: string, fallback: string[] = []) =>
    value == null ? fallback : stringList(value, label, true);
  const rebase = section(obj.rebase, "rebase");
  const doctor = section(obj.doctor, "doctor");
  const regenerate = list(rebase.regenerate, "rebase.regenerate");
  const command = optionalString(rebase.command, "rebase.command");
  if (regenerate.length > 0 && !command)
    throw new FactoryError("config rebase.regenerate needs rebase.command");
  return {
    gates: obj.gates.map(parseGate),
    artifacts: list(obj.artifacts, "artifacts"),
    providers: parseProviders(obj.providers),
    gateFiles: list(obj.gateFiles, "gateFiles"),
    known: list(obj.known, "known"),
    memory: optionalString(obj.memory, "memory") ?? "6G",
    timeoutSec: positive(obj.timeoutSec, "timeoutSec", 1800),
    mainPaths: list(obj.mainPaths, "mainPaths", ["backlog/**", "**.md"]),
    rebase: { join: list(rebase.join, "rebase.join"), regenerate, command },
    doctor: {
      prefixes: list(doctor.prefixes, "doctor.prefixes"),
      dirs: list(doctor.dirs, "doctor.dirs"),
      caches: list(doctor.caches, "doctor.caches"),
      minFreeGB: positive(doctor.minFreeGB, "doctor.minFreeGB", 10),
      maxLoad:
        doctor.maxLoad == null
          ? null
          : positive(doctor.maxLoad, "doctor.maxLoad", 1),
    },
  };
}

function section(value: unknown, label: string): Record<string, unknown> {
  if (value == null) return {};
  if (typeof value !== "object" || Array.isArray(value))
    throw new FactoryError(`config ${label} must be an object`);
  return value as Record<string, unknown>;
}

function optionalString(value: unknown, label: string): string | null {
  if (value == null) return null;
  if (typeof value !== "string" || value.trim() === "")
    throw new FactoryError(`config ${label} must be a non-empty string`);
  return value;
}

function positive(value: unknown, label: string, fallback: number): number {
  if (value == null) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
    throw new FactoryError(`config ${label} must be a positive number`);
  return value;
}

function parseGate(value: unknown): Gate {
  if (typeof value === "string" && value.trim() !== "") return value;
  const gate = section(value ?? 0, "gates entry");
  const run = optionalString(gate.run, "gate run");
  if (!run) throw new FactoryError("config gate needs a run command");
  const paths = stringList(gate.paths, "gate paths", false);
  return gate.otherwise == null
    ? { run, paths }
    : { run, paths, otherwise: parseGate(gate.otherwise) };
}

export function compilePathPattern(pattern: string): RegExp {
  let body = "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (ch === "*" && pattern[i + 1] === "*") {
      body += ".*";
      i++;
    } else if (ch === "*") body += "[^/]*";
    else if (ch === "?") body += "[^/]";
    else body += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${body}$`, "s");
}

export function matchesAny(file: string, patterns: string[]): boolean {
  return patterns.some((p) => compilePathPattern(p).test(file));
}

function gatePaths(gate: Gate): string[] {
  if (typeof gate === "string") return [];
  return [
    ...gate.paths,
    ...(gate.otherwise == null ? [] : gatePaths(gate.otherwise)),
  ];
}

// The commands to run for a candidate that changed `paths`, and those left out.
export function selectGates(
  config: FactoryConfig,
  paths: string[],
  everything: boolean,
): { run: string[]; skipped: string[] } {
  const named = [...config.known, ...config.gates.flatMap(gatePaths)];
  const all = everything || paths.some((file) => !matchesAny(file, named));
  const run: string[] = [];
  const skipped: string[] = [];
  const pick = (gate: Gate): void => {
    if (typeof gate === "string") run.push(gate);
    else if (all || paths.some((file) => matchesAny(file, gate.paths)))
      run.push(gate.run);
    else {
      skipped.push(gate.run);
      if (gate.otherwise != null) pick(gate.otherwise);
    }
  };
  config.gates.forEach(pick);
  return { run, skipped };
}

export function loadConfig(
  repo: string,
  explicit: string | null,
): FactoryConfig {
  const shown = gitRaw(repo, ["show", "main:tools/factory/gates.json"]);
  if (shown.status === 0) {
    if (explicit) {
      throw new FactoryError(
        "--config is refused because main already has tools/factory/gates.json",
      );
    }
    return parseConfig(
      shown.stdout.toString("utf8"),
      "main:tools/factory/gates.json",
    );
  }
  if (!explicit) {
    throw new FactoryError(
      "main has no committed tools/factory/gates.json; pass --config <file> to bootstrap",
    );
  }
  try {
    return parseConfig(readFileSync(explicit, "utf8"), explicit);
  } catch (err) {
    if (err instanceof FactoryError) throw err;
    throw new FactoryError(
      `cannot read config ${explicit}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

type Compared = {
  gates: Gate[];
  gateFiles: string[];
  known?: string[] | undefined;
  providers?: ProviderMap | undefined;
};

// Records from before providers and known were stored are not compared on them.
export function configsEqual(record: Compared, config: FactoryConfig): boolean {
  const shape = (c: Compared) =>
    JSON.stringify([
      c.gates,
      c.gateFiles,
      record.known ? c.known : null,
      record.providers
        ? Object.entries(c.providers ?? {}).sort(([a], [b]) =>
            a.localeCompare(b),
          )
        : null,
    ]);
  return shape(record) === shape(config);
}

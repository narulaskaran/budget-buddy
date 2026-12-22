import { readFileSync } from "node:fs";
import { FactoryError, gitRaw } from "./gitutil.ts";

export type ProviderMap = Record<string, string[]>;

export type FactoryConfig = {
  gates: string[];
  artifacts: string[];
  providers: ProviderMap;
  gateFiles: string[];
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
  return {
    gates: stringList(obj.gates, "gates", false),
    artifacts:
      obj.artifacts != null ? stringList(obj.artifacts, "artifacts", true) : [],
    providers: parseProviders(obj.providers),
    gateFiles:
      obj.gateFiles != null ? stringList(obj.gateFiles, "gateFiles", true) : [],
  };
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

const sameList = (a: string[], b: string[]) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

export function configsEqual(
  a: Pick<FactoryConfig, "gates" | "gateFiles">,
  b: Pick<FactoryConfig, "gates" | "gateFiles">,
): boolean {
  return sameList(a.gates, b.gates) && sameList(a.gateFiles, b.gateFiles);
}

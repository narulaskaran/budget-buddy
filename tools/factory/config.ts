import { readFileSync } from "node:fs";
import { FactoryError, gitRaw } from "./gitutil.ts";

export type FactoryConfig = {
  gates: string[];
  artifacts: string[];
};

export function parseConfig(text: string, source: string): FactoryConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new FactoryError(`cannot read config ${source}: ${detail}`);
  }
  if (!raw || typeof raw !== "object")
    throw new FactoryError(`config ${source} must be a JSON object`);
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.gates) || obj.gates.length === 0) {
    throw new FactoryError("config gates must be a non-empty list of commands");
  }
  const gates: string[] = [];
  for (const gate of obj.gates) {
    if (typeof gate !== "string" || gate.trim() === "") {
      throw new FactoryError(
        "config gates must be a non-empty list of commands",
      );
    }
    gates.push(gate);
  }
  let artifacts = ["test-results", "playwright-report"];
  if (obj.artifacts != null) {
    if (
      !Array.isArray(obj.artifacts) ||
      obj.artifacts.some((item) => typeof item !== "string")
    ) {
      throw new FactoryError("config artifacts must be a list of paths");
    }
    artifacts = obj.artifacts as string[];
  }
  return { gates, artifacts };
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
    const detail = err instanceof Error ? err.message : String(err);
    throw new FactoryError(`cannot read config ${explicit}: ${detail}`);
  }
}

export function configsEqual(a: FactoryConfig, b: FactoryConfig): boolean {
  return (
    a.gates.length === b.gates.length &&
    a.gates.every((gate, i) => gate === b.gates[i])
  );
}

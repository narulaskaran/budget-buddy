import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FactoryError } from "./gitutil.ts";

export type FactoryConfig = {
  gates: string[];
  regenerate: string | null;
  artifacts: string[];
};

export function defaultConfigPath(): string {
  return path.join(path.dirname(fileURLToPath(import.meta.url)), "gates.json");
}

export function loadConfig(file: string): FactoryConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new FactoryError(`cannot read config ${file}: ${detail}`);
  }
  if (!raw || typeof raw !== "object") {
    throw new FactoryError(`config ${file} must be a JSON object`);
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.gates) || obj.gates.length === 0) {
    throw new FactoryError("config gates must be a non-empty list of commands");
  }
  const gates: string[] = [];
  for (const gate of obj.gates) {
    if (typeof gate !== "string" || gate.trim() === "") {
      throw new FactoryError("config gates must be a non-empty list of commands");
    }
    gates.push(gate);
  }

  let regenerate: string | null = null;
  if (obj.regenerate != null && obj.regenerate !== "") {
    if (typeof obj.regenerate !== "string") {
      throw new FactoryError("config regenerate must be a command or null");
    }
    regenerate = obj.regenerate;
  }

  let artifacts = ["test-results", "playwright-report"];
  if (obj.artifacts != null) {
    if (!Array.isArray(obj.artifacts) || obj.artifacts.some((item) => typeof item !== "string")) {
      throw new FactoryError("config artifacts must be a list of paths");
    }
    artifacts = obj.artifacts as string[];
  }

  return { gates, regenerate, artifacts };
}

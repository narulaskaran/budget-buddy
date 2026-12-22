import type { ProviderMap } from "./config.ts";
import { FactoryError } from "./gitutil.ts";

function compilePattern(raw: string): RegExp {
  const pattern = raw.trim().toLowerCase();
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (pattern.includes("*") || pattern.includes("?")) {
    const body = pattern
      .split(/([*?])/)
      .map((p) => (p === "*" ? ".*" : p === "?" ? "." : esc(p)))
      .join("");
    return new RegExp(`^${body}$`);
  }
  return new RegExp(`^${esc(pattern)}(?:$|[-.\\s/])`);
}

export function providerOf(model: string, providers: ProviderMap): string {
  const name = model.trim().toLowerCase();
  const hits = Object.entries(providers)
    .filter(([, patterns]) =>
      patterns.some((p) => compilePattern(p).test(name)),
    )
    .map(([provider]) => provider);
  if (hits.length === 0) throw new FactoryError(`unknown model: ${model}`);
  if (hits.length > 1) {
    throw new FactoryError(
      `model ${model} matches multiple providers (${hits.join(", ")})`,
    );
  }
  return hits[0] ?? "";
}

export function assertDifferentProviders(
  builder: string,
  verifier: string,
  providers: ProviderMap,
): void {
  const left = providerOf(builder, providers);
  const right = providerOf(verifier, providers);
  if (left === right) {
    throw new FactoryError(
      `verifier and builder are the same provider (${left}): ${verifier} and ${builder}`,
    );
  }
}

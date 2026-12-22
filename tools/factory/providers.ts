import { FactoryError } from "./gitutil.ts";

// Known model families, matched on the lowercased name. Unknown names are refused.
export function providerOf(model: string): string {
  const name = model.trim().toLowerCase();
  if (!name) throw new FactoryError("unknown model: (empty)");

  const hits = new Set<string>();
  if (name.includes("claude") || name.includes("sonnet") || name.includes("opus")) {
    hits.add("anthropic");
  }
  if (name.includes("gpt")) hits.add("openai");
  if (name.includes("grok")) hits.add("xai");

  if (hits.size !== 1) {
    throw new FactoryError(`unknown model: ${model}`);
  }
  return [...hits][0];
}

export function assertDifferentProviders(builder: string, verifier: string): void {
  const builderProvider = providerOf(builder);
  const verifierProvider = providerOf(verifier);
  if (builderProvider === verifierProvider) {
    throw new FactoryError(
      `verifier and builder are the same provider (${builderProvider}): ${verifier} and ${builder}`,
    );
  }
}

import { FactoryError } from "./gitutil.ts";

// Anchored at the start of the model name so "octopus" and "not-a-gpt" do not match.
const ANTHROPIC = /^(claude|sonnet|opus)(?:$|[-.\s/])/;
const OPENAI = /^gpt(?:$|[-.\s/])/;
const XAI = /^grok(?:$|[-.\s/])/;

export function providerOf(model: string): string {
  const name = model.trim().toLowerCase();
  const hits: string[] = [];
  if (ANTHROPIC.test(name)) hits.push("anthropic");
  if (OPENAI.test(name)) hits.push("openai");
  if (XAI.test(name)) hits.push("xai");
  if (hits.length !== 1) throw new FactoryError(`unknown model: ${model}`);
  return hits[0] ?? "";
}

export function assertDifferentProviders(
  builder: string,
  verifier: string,
): void {
  const builderProvider = providerOf(builder);
  const verifierProvider = providerOf(verifier);
  if (builderProvider === verifierProvider) {
    throw new FactoryError(
      `verifier and builder are the same provider (${builderProvider}): ${verifier} and ${builder}`,
    );
  }
}

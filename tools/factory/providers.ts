import { FactoryError } from "./gitutil.ts";

const PROVIDERS: [RegExp, string][] = [
  [/^(claude|sonnet|opus)(?:$|[-.\s/])/, "anthropic"],
  [/^gpt(?:$|[-.\s/])/, "openai"],
  [/^grok(?:$|[-.\s/])/, "xai"],
  [/^gemini(?:$|[-.\s/])/, "google"],
  [/^composer(?:$|[-.\s/])/, "cursor"],
];

export function providerOf(model: string): string {
  const name = model.trim().toLowerCase();
  const hits = PROVIDERS.filter(([pattern]) => pattern.test(name)).map(
    (entry) => entry[1],
  );
  if (hits.length !== 1) throw new FactoryError(`unknown model: ${model}`);
  return hits[0] ?? "";
}

export function assertDifferentProviders(
  builder: string,
  verifier: string,
): void {
  const left = providerOf(builder);
  const right = providerOf(verifier);
  if (left === right) {
    throw new FactoryError(
      `verifier and builder are the same provider (${left}): ${verifier} and ${builder}`,
    );
  }
}

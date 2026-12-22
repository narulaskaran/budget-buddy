// What an agent suggests, said the same way wherever a person can answer it.
import type { Category, Suggestion } from "@/types";

/** From the server's ids. One whose category is gone says nothing. */
export function suggestionOf(
  given:
    | { categoryId: string; agent: string; reason: string | null }
    | null
    | undefined,
  categories: Map<string, Category> | undefined,
): Suggestion | undefined {
  const category = given && categories?.get(given.categoryId);
  return category
    ? { category, agent: given.agent, reason: given.reason }
    : undefined;
}

export function SuggestionWords({ agent, category, reason }: Suggestion) {
  return (
    <>
      {agent} suggests{" "}
      <strong className="font-semibold text-ink">{category.name}</strong>
      {reason && `: ${reason}`}
    </>
  );
}

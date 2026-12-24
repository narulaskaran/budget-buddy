import type { Guess } from "@/types";

/**
 * How a payment that may be a transfer is asked about. Money coming in can't be
 * "spending" to the person reading, though both count the same way in totals.
 */
export const transferWords = (cents: number) =>
  cents > 0
    ? {
        short: "Transfer, or someone paying you?",
        ask: "Your own account, or someone paying you?",
        other: "Someone else",
        done: "Counted as money from someone else",
      }
    : {
        short: "Transfer or spending?",
        ask: "Your own account, or spending?",
        other: "Spending",
        done: "Counted as spending",
      };

type Given = {
  type: "regular" | "income" | "transfer";
  typeConfidence: number;
  categoryId: string;
  categoryConfidence: number;
};
/** From the server's guess. For a question it is about the answer. */
export function guessOf(
  given: Given | null | undefined,
  question: boolean,
  category: (id: string) => Guess["category"] | null | undefined,
): Guess | undefined {
  if (!given) return undefined;
  const spending = given.type !== "transfer";
  return {
    spending,
    sure: question ? given.typeConfidence : given.categoryConfidence,
    category: (spending && category(given.categoryId)) || undefined,
  };
}

export const percent = (sure: number) => `${Math.floor(sure * 100)}% sure`;

/** What the likelier answer to a question is. */
export const guessWords = (guess: Guess, cents: number) =>
  `Probably ${
    guess.spending
      ? (cents > 0 ? "someone else" : "spending") +
        (guess.category ? `, under ${guess.category.name}` : "")
      : "your own account"
  } · ${percent(guess.sure)}`;

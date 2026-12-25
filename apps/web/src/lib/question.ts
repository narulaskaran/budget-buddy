import { typeNames } from "@/lib/txn-type";
import type { Category, Guess, TxnType } from "@/types";

/**
 * How a payment that may be a transfer is asked about. Money coming in can't be
 * "spending" to the person reading, though both count the same way in totals.
 */
export const transferWords = (cents: number) =>
  cents > 0
    ? {
        like: "Money in from",
        short: "Transfer, or someone paying you?",
        ask: "Your own account, or someone paying you?",
        other: "Someone else",
        done: "Counted as money from someone else",
      }
    : {
        like: "Money out to",
        short: "Transfer or spending?",
        ask: "Your own account, or spending?",
        other: "Spending",
        done: "Counted as spending",
      };

/**
 * What the answer that isn't "own account" is called. Money that looks like
 * income is said to be income, since that is what the answer then makes it.
 */
export const otherWord = (cents: number, guess?: Guess) =>
  guess?.type === "income" ? typeNames.income : transferWords(cents).other;

/**
 * What the bank says beyond the name shown: its own text, then anyone else it
 * names. Nothing when it only repeats the name.
 */
export function bankWords(
  merchant: string,
  text: string,
  parties: readonly string[] = [],
): string | undefined {
  const plain = (words: string) =>
    words.trim().replace(/\s+/g, " ").toLowerCase();
  const seen = new Set([plain(merchant), ""]);
  return (
    [text, ...parties]
      .filter((words) => !seen.has(plain(words)) && seen.add(plain(words)))
      .join(" · ") || undefined
  );
}

type Given = {
  type: TxnType;
  typeConfidence: number;
  categoryId: string | null;
  categoryConfidence: number;
};
/**
 * From the server's guess: a type, and a category of that type. `settled` when
 * the type is not in doubt, so how sure it is speaks of the category.
 */
export function guessOf(
  given: Given | null | undefined,
  settled: boolean,
  category: (id: string) => Category | null | undefined,
): Guess | undefined {
  if (!given) return undefined;
  const found = category(given.categoryId ?? "");
  return {
    type: given.type,
    sure: settled ? given.categoryConfidence : given.typeConfidence,
    category: found?.type === given.type ? found : undefined,
  };
}

export const percent = (sure: number) => `${Math.floor(sure * 100)}% sure`;

/** What the likelier answer to a question is. */
export const guessWords = (guess: Guess, cents: number) =>
  `Probably ${
    guess.type === "transfer"
      ? "your own account"
      : (guess.type === "income"
          ? "income"
          : cents > 0
            ? "someone else"
            : "spending") +
        (guess.category ? `, under ${guess.category.name}` : "")
  } · ${percent(guess.sure)}`;

const looks: Record<TxnType, string> = {
  regular: "spending",
  income: "income",
  transfer: "a transfer",
};
/** A guess that what it counts as is wrong. Nothing changes until accepted. */
export const doubtWords = (guess: Guess) =>
  `Looks like ${looks[guess.type]}${
    guess.category ? `, under ${guess.category.name}` : ""
  } · ${percent(guess.sure)}`;

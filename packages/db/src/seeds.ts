// First labels for rows nobody has looked at, from a decision model: any service
// that speaks the System One API. They teach the classifier less than a person's
// own word does, and a person's word on a row replaces its seed.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { Label, TransactionType } from "@budget-buddy/domain";
import type { CategoryLabel, Labels } from "./labels.ts";

type Open = Labels["open"][number];
export interface Seed {
  id: string;
  type: TransactionType;
  typeConfidence: number;
  categoryId: string;
  categoryConfidence: number;
}
export type Category = { id: string; name: string; groupName: string };
export type Ask = (body: object) => Promise<{
  answers?: Record<
    string,
    { choice?: string; probabilities?: Record<string, number> }
  >;
  usage?: { input_tokens?: number };
}>;

const TYPE_MEANINGS: Record<TransactionType, string> = {
  regular:
    "Spending, a bill, a fee, or a refund: money for goods or services, or a payment to or from another person",
  income: "Money earned: pay, interest, dividends, a tax refund or a benefit",
  transfer:
    "Money moved between this person's own accounts: a card payment, savings, a brokerage, a top-up or a withdrawal to their own bank",
};

/** What is sent: no names of people, dates, account names or long numbers. */
export function question(row: Open, categories: readonly Category[]) {
  const hide = (text: string) => text.replace(/\d{4,}/g, "#");
  const options = new Map(
    categories.map((c) => [`${c.groupName}: ${c.name}`, c.id]),
  );
  if (options.size !== categories.length)
    throw new Error("Two categories in one group have the same name");
  return {
    options,
    body: {
      state: {
        ...(row.paid
          ? { merchant: "Another person, through a payment app" }
          : {
              merchant: hide(row.merchant),
              bankDescription: hide(row.description),
            }),
        ...(row.bankNote ? { paymentNote: hide(row.bankNote) } : {}),
        direction: row.amountCents < 0 ? "money out" : "money in",
        amount: (Math.abs(row.amountCents) / 100).toFixed(2),
        account: row.accountKind,
        bankCategory: row.plaidDetailed ?? row.plaidPrimary ?? "unknown",
      },
      questions: {
        type: {
          type: "choice",
          instructions:
            "What kind of transaction is this in one person's budget? The bank's category may be wrong.",
          criteria: TYPE_MEANINGS,
        },
        category: {
          type: "choice",
          instructions:
            "Which of this person's budget categories fits best? The bank's category may be wrong.",
          criteria: Object.fromEntries(
            [...options.keys()].map((name) => [name, name]),
          ),
        },
      },
    },
  };
}

export async function askSeed(
  row: Open,
  categories: readonly Category[],
  ask: Ask,
): Promise<{ seed: Seed; tokens: number }> {
  const { options, body } = question(row, categories);
  const { answers, usage } = await ask(body);
  const type = answers?.type?.choice,
    category = answers?.category?.choice;
  const categoryId = category ? options.get(category) : undefined;
  if (!type || !Object.hasOwn(TYPE_MEANINGS, type) || !categoryId)
    throw new Error("The decision model gave no usable answer");
  const sure = (name: "type" | "category", choice: string) => {
    const p = answers?.[name]?.probabilities?.[choice];
    return typeof p === "number" && p >= 0 && p <= 1 ? p : 0;
  };
  return {
    seed: {
      id: row.id,
      type: type as TransactionType,
      typeConfidence: sure("type", type),
      categoryId,
      categoryConfidence: sure("category", category!),
    },
    tokens: usage?.input_tokens ?? 0,
  };
}

export function readSeeds(file: string): Seed[] {
  return existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf8")) as Seed[])
    : [];
}

/** Whole or not at all, and readable by its owner only. */
export function writeSeeds(file: string, seeds: readonly Seed[]) {
  writeFileSync(`${file}.tmp`, JSON.stringify(seeds), { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}

/** Tried on real labels: with more, seeds began to outvote the person. */
export const SEED_WEIGHT = 0.1;

/**
 * Seeds as labels. One for a row somebody has since settled is dropped. A
 * category is only taught where the bank has none: a decision model often
 * disagrees with the bank in ways this person does not.
 */
export function seedLabels(
  seeds: readonly Seed[],
  { open }: Pick<Labels, "open">,
  /** The categories it may teach, and the type each is for. */
  allowed: ReadonlyMap<string, TransactionType>,
  weight = SEED_WEIGHT,
): Pick<Labels, "types" | "categories"> {
  const rows = new Map(open.map((row) => [row.id, row]));
  const types: Label[] = [],
    categories: CategoryLabel[] = [];
  for (const seed of seeds) {
    const row = rows.get(seed.id);
    if (!row) continue;
    types.push({
      ...row,
      hint: row.typeHint,
      answer: seed.type,
      weight: weight * seed.typeConfidence,
    });
    if (row.categoryHint === null && allowed.get(seed.categoryId) === seed.type)
      categories.push({
        ...row,
        hint: row.categoryHint,
        answer: seed.categoryId,
        type: seed.type,
        weight: weight * seed.categoryConfidence,
      });
  }
  return { types, categories };
}

// The one tool of the `suggest` scope.
import { z } from "zod";
import { suggestCategories } from "@budget-buddy/db/suggestions";
import type { Tool } from "./index.ts";
import { reply } from "./reply.ts";

const input = {
  suggestions: z
    .array(
      z.strictObject({
        transaction_id: z.string().max(100),
        category: z.string().min(1).max(200).describe("Name or id."),
        reason: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .describe("One short sentence. The user reads it."),
      }),
    )
    .min(1)
    .max(50),
};

export const suggestTool: Tool<typeof input> = {
  name: "suggest_categories",
  title: "Suggest categories",
  scope: "suggest",
  description:
    'Suggest a category for up to 50 transactions. Each waits in the user\'s To Review list under your name with your reason, and no total changes until they accept it. Skips what the user has already categorised or reviewed. Good candidates: search_transactions with needs_review true, or with categories ["Uncategorized"].',
  input,
  run({ suggestions }, { db, names, agent }) {
    const { suggested, skipped } = suggestCategories(
      db,
      agent.id,
      suggestions.map((s) => ({
        transactionId: s.transaction_id,
        categoryId: names.id("category", s.category),
        reason: s.reason.replace(/\s+/g, " "),
      })),
    );
    return reply({
      suggested: suggested.length,
      ...(skipped.length && {
        skipped: skipped.map(({ transactionId, why }) => ({
          transaction_id: transactionId,
          why,
        })),
      }),
      next: "The user accepts or changes them in To Review.",
    });
  },
};

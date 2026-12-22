import { z } from "@hono/zod-openapi";

export const ErrorSchema = z
  .object({
    error: z.object({
      code: z.string(),
      message: z.string(),
      fields: z.record(z.string(), z.string()).optional(),
    }),
  })
  .openapi("Error");

export const PageQuery = z.object({
  cursor: z
    .string()
    .min(1)
    .optional()
    .openapi({ description: "Opaque cursor from the previous page" }),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const Money = z.number().int().nullable();

export const SuggestionSchema = z
  .object({
    categoryId: z.string(),
    reason: z.string().nullable(),
    agent: z.string(),
  })
  .openapi("Suggestion", {
    description:
      "A category an agent suggests. It counts for nothing until accepted.",
  });

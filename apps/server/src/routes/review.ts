import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import { CursorError } from "@budget-buddy/db/cursor";
import { answerReview, listReview } from "@budget-buddy/db/review";
import { TransactionError } from "@budget-buddy/db/transactions";
import type { AppDeps } from "../app.ts";
import { ApiError } from "../errors.ts";
import { ErrorSchema, PageQuery, SuggestionSchema } from "./common.ts";

export const ReviewItem = z
  .object({
    id: z.string(),
    date: z.string(),
    amountCents: z.number().int(),
    merchant: z.string(),
    description: z.string(),
    parties: z.array(z.string()).openapi({
      description: "Who else the bank names, besides the merchant shown.",
    }),
    accountId: z.string(),
    categoryId: z.string().nullable(),
    type: z.string().nullable(),
    typeReason: z.string().nullable(),
    pending: z.boolean(),
    why: z.array(z.string()),
    likelyCategories: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        count: z.number().int(),
      }),
    ),
    question: z.literal("own-account-or-spending").nullable(),
    suggestion: SuggestionSchema.nullable(),
    guess: z
      .object({
        type: z.enum(["regular", "income", "transfer"]),
        typeConfidence: z.number(),
        categoryId: z.string().nullable(),
        categoryConfidence: z.number(),
      })
      .nullable()
      .openapi({
        description:
          "What Budget Buddy makes of it from your own categories, with how sure it is, from 0 to 1. Null when learning is off.",
      }),
  })
  .openapi("ReviewItem");

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/review",
  request: { query: PageQuery.strict() },
  responses: {
    200: {
      description: "Review queue",
      content: {
        "application/json": {
          schema: z.object({
            items: z.array(ReviewItem),
            nextCursor: z.string().nullable(),
          }),
        },
      },
    },
    400: {
      description: "Invalid query",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

const answerRoute = createRoute({
  method: "post",
  path: "/api/v1/review/{id}/answer",
  request: {
    params: z.object({ id: z.string() }),
    query: z.object({}).strict(),
    body: {
      content: {
        "application/json": {
          schema: z
            .object({
              choice: z.enum(["own-account", "spending", "income", "exclude"]),
              remember: z.boolean().optional(),
              categoryId: z.string().nullable().optional(),
            })
            .strict(),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Answer recorded",
      content: {
        "application/json": {
          schema: z.object({
            id: z.string(),
            batch: z.string(),
            ruleId: z.string().nullable(),
          }),
        },
      },
    },
    400: {
      description: "Invalid",
      content: { "application/json": { schema: ErrorSchema } },
    },
    404: {
      description: "Missing",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

export function registerReview(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  deps: AppDeps,
) {
  app.openapi(listRoute, (c) => {
    const query = c.req.valid("query");
    try {
      return c.json(
        listReview(deps.db, {
          cursor: query.cursor,
          limit: query.limit ?? 50,
        }),
        200,
      );
    } catch (error) {
      if (error instanceof CursorError)
        throw new ApiError(
          400,
          "validation_error",
          "Check the highlighted fields.",
          { cursor: "Enter a valid cursor." },
        );
      throw error;
    }
  });
  app.openapi(answerRoute, (c) => {
    try {
      return c.json(
        answerReview(deps.db, c.req.valid("param").id, c.req.valid("json")),
        200,
      );
    } catch (error) {
      if (error instanceof TransactionError)
        throw new ApiError(
          error.status,
          error.status === 404 ? "not_found" : "validation_error",
          error.message,
          error.field ? { [error.field]: error.message } : undefined,
        );
      throw error;
    }
  });
}

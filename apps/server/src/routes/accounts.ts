import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import { listAccounts } from "@budget-buddy/db/accounts";
import { CursorError } from "@budget-buddy/db/cursor";
import type { AppDeps } from "../app.ts";
import { ApiError } from "../errors.ts";
import { ErrorSchema, Money, PageQuery } from "./common.ts";

const AccountSchema = z
  .object({
    id: z.string(),
    connectionId: z.string().nullable(),
    kind: z.string(),
    name: z.string().nullable(),
    userName: z.string().nullable(),
    closedDate: z.string().nullable(),
    mask: z.string().nullable(),
    currency: z.string(),
    balanceCents: Money,
    availableBalanceCents: Money,
    creditLimitCents: Money,
    asOf: z.string().nullable(),
  })
  .openapi("Account");

const accountsRoute = createRoute({
  method: "get",
  path: "/api/v1/accounts",
  request: { query: PageQuery },
  responses: {
    200: {
      description: "Accounts",
      content: {
        "application/json": {
          schema: z.object({
            items: z.array(AccountSchema),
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

export function registerAccounts(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  deps: AppDeps,
) {
  app.openapi(accountsRoute, (c) => {
    const query = c.req.valid("query");
    try {
      return c.json(
        listAccounts(deps.db, {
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
          {
            cursor: "Enter a valid cursor.",
          },
        );
      throw error;
    }
  });
}

import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import {
  listHoldings,
  listInvestmentTransactions,
} from "@budget-buddy/db/holdings";
import { CursorError } from "@budget-buddy/db/cursor";
import type { AppDeps } from "../app.ts";
import { ApiError } from "../errors.ts";
import { ErrorSchema, Money, PageQuery } from "./common.ts";
import { throwAccount } from "./accounts.ts";

const HoldingSchema = z
  .object({
    id: z.string(),
    accountId: z.string(),
    currency: z.string(),
    securityId: z.string().nullable(),
    name: z.string().nullable(),
    ticker: z.string().nullable(),
    date: z.string(),
    quantity: z.string().nullable(),
    priceCents: Money,
    valueCents: z.number().int(),
    costBasisCents: Money,
    gainCents: Money,
  })
  .openapi("Holding");

const InvestmentSchema = z
  .object({
    id: z.string(),
    accountId: z.string(),
    securityId: z.string().nullable(),
    date: z.string(),
    amountCents: z.number().int(),
    feesCents: Money,
    quantity: z.string().nullable(),
    priceCents: Money,
    action: z.string().nullable(),
    securityName: z.string().nullable(),
    ticker: z.string().nullable(),
  })
  .openapi("InvestmentTransaction");

const holdingsRoute = createRoute({
  method: "get",
  path: "/api/v1/holdings",
  request: {
    query: z.object({
      accountId: z.string().optional(),
      combined: z.enum(["true", "false"]).optional(),
    }),
  },
  responses: {
    200: {
      description: "Latest holdings",
      content: {
        "application/json": {
          schema: z.object({ items: z.array(HoldingSchema) }),
        },
      },
    },
    404: {
      description: "Missing account",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

const investmentsRoute = createRoute({
  method: "get",
  path: "/api/v1/investment-transactions",
  request: {
    query: PageQuery.extend({ accountId: z.string().optional() }),
  },
  responses: {
    200: {
      description: "Investment transactions",
      content: {
        "application/json": {
          schema: z.object({
            items: z.array(InvestmentSchema),
            nextCursor: z.string().nullable(),
          }),
        },
      },
    },
    400: {
      description: "Invalid query",
      content: { "application/json": { schema: ErrorSchema } },
    },
    404: {
      description: "Missing account",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

export function registerHoldings(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  deps: AppDeps,
) {
  app.openapi(holdingsRoute, (c) => {
    const query = c.req.valid("query");
    try {
      return c.json(
        listHoldings(deps.db, {
          accountId: query.accountId,
          combined: query.combined === "true",
        }),
        200,
      );
    } catch (error) {
      throwAccount(error);
    }
  });

  app.openapi(investmentsRoute, (c) => {
    const query = c.req.valid("query");
    try {
      return c.json(
        listInvestmentTransactions(deps.db, {
          cursor: query.cursor,
          limit: query.limit ?? 50,
          accountId: query.accountId,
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
      throwAccount(error);
    }
  });
}

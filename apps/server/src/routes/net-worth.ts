import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import { netWorthHistory, netWorthNow } from "@budget-buddy/db/balances";
import type { AppDeps } from "../app.ts";
import { ErrorSchema } from "./common.ts";
import { throwAccount } from "./accounts.ts";

const nowRoute = createRoute({
  method: "get",
  path: "/api/v1/net-worth",
  responses: {
    200: {
      description: "Net worth now",
      content: {
        "application/json": {
          schema: z
            .object({
              totalCents: z.number().int(),
              assetsCents: z.number().int(),
              debtsCents: z.number().int(),
              byKind: z.record(z.string(), z.number().int()),
              unknownAccountIds: z.array(z.string()),
              foreignAccountIds: z.array(z.string()),
              estimated: z.boolean(),
              estimatedAccountIds: z.array(z.string()),
              notice: z.string().nullable(),
            })
            .openapi("NetWorth"),
        },
      },
    },
  },
});

const historyRoute = createRoute({
  method: "get",
  path: "/api/v1/net-worth/history",
  request: {
    query: z.object({
      from: z.string().optional(),
      to: z.string().optional(),
      interval: z.enum(["day", "week", "month"]).optional(),
    }),
  },
  responses: {
    200: {
      description: "Net worth over time",
      content: {
        "application/json": {
          schema: z.object({
            interval: z.enum(["day", "week", "month"]),
            from: z.string().nullable(),
            to: z.string(),
            notice: z.string().nullable(),
            change: z
              .object({
                fromDate: z.string(),
                toDate: z.string(),
                cents: z.number().int(),
                joinedCents: z.number().int(),
                joinedAccountIds: z.array(z.string()),
                byKind: z.record(z.string(), z.number().int()),
              })
              .nullable(),
            points: z.array(
              z.object({
                date: z.string(),
                totalCents: z.number().int(),
                byKind: z.record(z.string(), z.number().int()),
                unknownAccountIds: z.array(z.string()),
                foreignAccountIds: z.array(z.string()),
                estimated: z.boolean(),
                estimatedAccountIds: z.array(z.string()),
                joinedAccountIds: z.array(z.string()),
              }),
            ),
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

export function registerNetWorth(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  deps: AppDeps,
) {
  app.openapi(nowRoute, (c) => c.json(netWorthNow(deps.db), 200));
  app.openapi(historyRoute, (c) => {
    try {
      return c.json(
        netWorthHistory(deps.db, {
          ...c.req.valid("query"),
          today: deps.today(),
        }),
        200,
      );
    } catch (error) {
      throwAccount(error);
    }
  });
}

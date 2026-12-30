// The first page asks once: the month, the few things that need a look, and
// whether the banks and backups are well.
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import { overviewPage } from "@budget-buddy/db/analytics";
import type { AppDeps } from "../app.ts";
import { Overview, UnusualItem } from "./analytics.ts";
import { Bank } from "./connections.ts";
import { ReviewItem } from "./review.ts";

const Page = Overview.omit({ kind: true })
  .extend({
    pending: z.object({
      count: z.number().int(),
      chargesCents: z.number().int(),
      creditsCents: z.number().int(),
      foreignCount: z.number().int(),
    }),
    hasAccounts: z.boolean().openapi({
      description: "False on a new install: nothing is linked or entered yet.",
    }),
    review: z.array(
      ReviewItem.extend({
        suggestedCategoryId: z.string().nullable().openapi({
          description:
            "What one tap files it under. Null when it needs more than a category.",
        }),
      }),
    ),
    unusual: z.array(UnusualItem),
    categories: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        emoji: z.string(),
        colour: z.string().nullable(),
        type: z.enum(["regular", "income", "transfer"]),
      }),
    ),
    connections: z.array(Bank).openapi({
      description: "Only the banks that need something from you.",
    }),
    backups: z
      .object({
        kind: z.enum(["failed", "missing", "old"]),
        latestAt: z.string().nullable(),
        message: z.string().nullable(),
      })
      .nullable()
      .openapi({ description: "Null while backups are well." }),
  })
  .openapi("OverviewPage");

const route = createRoute({
  method: "get",
  path: "/api/v1/overview",
  request: { query: z.object({}).strict() },
  responses: {
    200: {
      description: "Everything the Overview page shows",
      content: { "application/json": { schema: Page } },
    },
  },
});

const WELL = new Set(["upToDate", "importing", "unused", "removed"]);

export function registerOverview(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  deps: AppDeps,
) {
  app.openapi(route, (c) => {
    const backups = deps.backups?.overview();
    return c.json(
      {
        ...overviewPage(deps.db, deps.today()),
        connections: (deps.linking?.list().banks ?? []).filter(
          (bank) => !WELL.has(bank.status),
        ),
        backups: backups?.warning
          ? {
              kind: backups.warning,
              latestAt: backups.items.find((copy) => !copy.damaged)?.at ?? null,
              message: backups.lastAttempt?.message ?? null,
            }
          : null,
      },
      200,
    );
  });
}

import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import { readMonthSummary } from "@budget-buddy/db/budgets";
import type { AppDeps } from "../app.ts";
import { ErrorSchema } from "./common.ts";
import { fromCatalog } from "./catalog.ts";

const CategoryBudgetSchema = z.object({
  categoryId: z.string(),
  budgeted: z.boolean(),
  budgetCents: z.number().int(),
  rolloverInCents: z.number().int(),
  effectiveCents: z.number().int(),
  netSpendCents: z.number().int(),
  recurringSpentCents: z.number().int(),
  expectedCents: z.number().int(),
});

export const MonthSummarySchema = z
  .object({
    month: z.string(),
    day: z.number().int(),
    daysInMonth: z.number().int(),
    mode: z.enum(["budget", "no-budget"]),
    netSpendCents: z.number().int(),
    nonRecurringSpendCents: z.number().int(),
    spentToDateCents: z.number().int(),
    recurringPaidCents: z.number().int(),
    recurringExpectedCents: z.number().int(),
    expectedBackCents: z.number().int(),
    earlierSpendCents: z.number().int(),
    budgetCents: z.number().int().nullable(),
    freeToSpendCents: z.number().int().nullable(),
    paceCeilingCents: z.number().int().nullable(),
    unbudgetedSpendCents: z.number().int(),
    unansweredOutCents: z.number().int(),
    unansweredInCents: z.number().int(),
    categories: z.array(CategoryBudgetSchema),
    averageCents: z.number().int().nullable(),
    averagePaceCents: z.number().int().nullable(),
    averageMonths: z.array(z.string()),
    foreignAccountIds: z.array(z.string()),
    billsCents: z.number().int(),
    daysLeft: z.number().int(),
  })
  .openapi("MonthSummary");

const summaryRoute = createRoute({
  method: "get",
  path: "/api/v1/months/{month}",
  request: {
    params: z.object({
      month: z.string().regex(/^(19|20)\d{2}-(0[1-9]|1[0-2])$/),
    }),
  },
  responses: {
    200: {
      description: "Month summary for Overview and Budgets",
      content: { "application/json": { schema: MonthSummarySchema } },
    },
    400: {
      description: "Invalid month",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

export function registerMonths(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  deps: AppDeps,
) {
  app.openapi(summaryRoute, (c) =>
    c.json(
      fromCatalog(() =>
        readMonthSummary(deps.db, c.req.valid("param").month, deps.today()),
      ),
      200,
    ),
  );
}

import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import {
  COMPARISONS,
  DIMENSIONS,
  MEASURES,
  SORTS,
  UNITS,
  analyze,
} from "@budget-buddy/db/analytics";
import { FilterError } from "@budget-buddy/db/filters";
import type { AppDeps } from "../app.ts";
import { ApiError } from "../errors.ts";
import { ErrorSchema } from "./common.ts";
import { MonthSummarySchema } from "./months.ts";

const cents = z.number().int();
const date = z.string().openapi({ example: "2026-03-01" });
const basis = z.enum(["cash", "budget"]);

const Range = z
  .union([
    z.object({ from: date, to: date }).strict(),
    z
      .object({
        last: z.number().int().min(1),
        unit: z.enum(UNITS),
        until: z.enum(["end", "today", "last"]).optional(),
      })
      .strict()
      .openapi({
        description:
          "Calendar units ending with today's: last 1 month is this month. until says where it stops: end (the default) is the end of today's unit, today is today, and last leaves today's unit out, so that last 1 month is the month before.",
      }),
  ])
  .openapi("AnalyticsRange");

const scope = {
  range: Range,
  date: basis.optional(),
  filters: z
    .union([z.string(), z.record(z.string(), z.unknown())])
    .optional()
    .openapi({
      description:
        "The transaction filters, as text or an object, without from, to or date.",
    }),
  includeExcluded: z.boolean().optional(),
};

const query = {
  measure: z.enum(MEASURES),
  ...scope,
  groupBy: z.array(z.enum(DIMENSIONS)).max(2).optional(),
  compare: z.enum(COMPARISONS).optional(),
  sort: z.enum(SORTS).optional(),
  limit: z.number().int().min(1).max(1000).optional(),
};
/** The question a saved view keeps. */
export const Query = z.object(query).strict().openapi("SavedQuery");

const Request = z
  .discriminatedUnion("kind", [
    z
      .object({ kind: z.literal("query"), ...query })
      .strict()
      .openapi("AnalyticsQuery", {
        description:
          "date defaults to budget. average is monthly spending. Groups by date are in date order and include empty periods.",
      }),
    z
      .object({
        kind: z.literal("cash-flow"),
        ...scope,
        compare: z.enum(COMPARISONS).optional(),
      })
      .strict()
      .openapi("AnalyticsCashFlowRequest", {
        description: "date defaults to cash.",
      }),
    z
      .object({ kind: z.literal("overview") })
      .strict()
      .openapi("AnalyticsOverviewRequest"),
    z
      .object({ kind: z.literal("unusual") })
      .strict()
      .openapi("AnalyticsUnusualRequest"),
  ])
  .openapi("AnalyticsRequest");

const leaf = {
  key: z.string().nullable(),
  label: z.string(),
  other: z.literal(true).optional(),
  value: cents,
  previous: cents.optional(),
};
const Leaf = z.object(leaf).openapi("AnalyticsSubgroup");
const Group = z
  .object({ ...leaf, groups: z.array(Leaf).optional() })
  .openapi("AnalyticsGroup");
const RangeOut = z.object({ from: date, to: date });

const QueryResult = z
  .object({
    kind: z.literal("query"),
    measure: z.enum(MEASURES),
    date: basis,
    range: RangeOut,
    previousRange: RangeOut.optional(),
    groupBy: z.array(z.enum(DIMENSIONS)),
    total: cents,
    previousTotal: cents.optional(),
    groups: z.array(Group),
    rowsCountTwice: z.boolean(),
    foreignCount: z.number().int(),
  })
  .openapi("AnalyticsQueryResult", {
    description:
      "Values are cents, or a number of transactions for count. Other currencies are left out.",
  });

const CashFlow = z
  .object({
    kind: z.literal("cash-flow"),
    date: basis,
    range: RangeOut,
    incomeCents: cents,
    spendingCents: cents,
    leftCents: cents,
    previous: z
      .object({ range: RangeOut, incomeCents: cents, spendingCents: cents })
      .optional(),
    firstDate: date.nullable(),
    nodes: z.array(
      z.object({
        id: z.string(),
        kind: z.enum([
          "income",
          "total",
          "group",
          "category",
          "left",
          "shortfall",
        ]),
        label: z.string(),
        key: z.string().nullable(),
        cents,
      }),
    ),
    links: z.array(z.object({ source: z.string(), target: z.string(), cents })),
    unpaired: z.object({ outCents: cents, inCents: cents }),
    foreignCount: z.number().int(),
  })
  .openapi("AnalyticsCashFlow");

export const Overview = z
  .object({
    kind: z.literal("overview"),
    today: date,
    summary: MonthSummarySchema,
    pace: z.array(
      z.object({
        day: z.number().int(),
        spentCents: cents.nullable(),
        ceilingCents: cents.nullable(),
      }),
    ),
    projection: z
      .object({ totalCents: cents, months: z.array(z.string()) })
      .nullable()
      .openapi({
        description:
          "Spending by the end of the month (including bills only in no-budget mode), if the days left go like those of `months`, or like this month's when it is empty. Null when there is too little to go by, or no day left.",
      }),
    reviewCount: z.number().int(),
    budgets: z.array(
      z.object({
        categoryId: z.string(),
        name: z.string(),
        effectiveCents: cents,
        netSpendCents: cents,
        expectedCents: cents,
        remainingCents: cents,
      }),
    ),
    bills: z.array(
      z.object({
        id: z.string(),
        recurringId: z.string(),
        name: z.string(),
        dueDate: date,
        amountCents: cents,
        status: z.enum(["expected", "overdue"]),
        categoryId: z.string().nullable(),
        scheduled: z.boolean().openapi({
          description:
            "A charge somebody scheduled, not a bill's own estimate. It has no `recurringId`.",
        }),
      }),
    ),
    missedCharges: z
      .array(
        z.object({
          id: z.string(),
          merchant: z.string(),
          amountCents: cents,
          dueDate: date,
          daysLate: z.number().int(),
          possibleCount: z.number().int(),
        }),
      )
      .openapi({
        description:
          "Scheduled charges past their date and a few days' grace, with nothing from the bank.",
      }),
    net: z.object({
      incomeCents: cents,
      spendingCents: cents,
      netCents: cents,
    }),
  })
  .openapi("AnalyticsOverview");

export const UnusualItem = z
  .object({
    rule: z.enum([
      "large-charge",
      "new-recurring",
      "price-rise",
      "category-high",
    ]),
    why: z.string(),
    date,
    amountCents: cents,
    usualCents: cents.nullable(),
    transactionId: z.string().nullable(),
    recurringId: z.string().nullable(),
    categoryId: z.string().nullable(),
  })
  .openapi("UnusualItem");
const Unusual = z
  .object({ kind: z.literal("unusual"), items: z.array(UnusualItem) })
  .openapi("AnalyticsUnusual");

const route = createRoute({
  method: "post",
  path: "/api/v1/analytics",
  request: {
    query: z.object({}).strict(),
    body: {
      required: true,
      content: { "application/json": { schema: Request } },
    },
  },
  responses: {
    200: {
      description: "The answer, of the same kind as the request. Reads only.",
      content: {
        "application/json": {
          schema: z
            .union([QueryResult, CashFlow, Overview, Unusual])
            .openapi("AnalyticsResult"),
        },
      },
    },
    400: {
      description: "Invalid request",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

export function registerAnalytics(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  deps: AppDeps,
) {
  app.openapi(route, (c) => {
    try {
      return c.json(analyze(deps.db, c.req.valid("json"), deps.today()), 200);
    } catch (error) {
      if (error instanceof FilterError)
        throw new ApiError(
          400,
          "validation_error",
          "Check the highlighted fields.",
          { [error.field]: error.message },
        );
      throw error;
    }
  });
}

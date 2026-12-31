import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import {
  applyBudgets,
  budgetSuggestions,
  clearBudget,
  readAverage,
  setAverage,
  readBudgeting,
  readBudgets,
  setBudget,
  setBudgeting,
  setRollover,
} from "@budget-buddy/db/budgets";
import type { AppDeps } from "../app.ts";
import { ErrorSchema } from "./common.ts";
import { fromCatalog } from "./catalog.ts";

const MonthQuery = z.object({
  month: z
    .string()
    .regex(/^(19|20)\d{2}-(0[1-9]|1[0-2])$/)
    .openapi({ description: "Calendar month as YYYY-MM" }),
});

const CategoryBudgetSchema = z
  .object({
    categoryId: z.string(),
    budgeted: z.boolean(),
    budgetCents: z.number().int(),
    rolloverInCents: z.number().int(),
    effectiveCents: z.number().int(),
    netSpendCents: z.number().int(),
    recurringSpentCents: z.number().int(),
    expectedCents: z.number().int(),
    source: z.enum(["this-month", "from-now-on"]).nullable(),
    baselineCents: z.number().int().nullable(),
    overrideCents: z.number().int().nullable(),
    rolloverStartMonth: z.string().nullable(),
    leftCents: z.number().int(),
    payoffMonths: z.number().int().nullable(),
    nextMonthCents: z.number().int().nullable(),
    nextChangeMonth: z.string().nullable(),
  })
  .openapi("CategoryBudget");

/** Set on writes, for Undo. */
const Batch = z.string().nullable().optional();

const BudgetsSchema = z
  .object({
    month: z.string(),
    budgetingOff: z.boolean(),
    planned: z.boolean(),
    uncategorizedSpendCents: z.number().int(),
    groups: z.array(
      z.object({
        groupId: z.string(),
        spentCents: z.number().int(),
        budgetedSpentCents: z.number().int(),
        limitCents: z.number().int(),
      }),
    ),
    items: z.array(CategoryBudgetSchema),
    batch: Batch,
  })
  .openapi("Budgets");

const error = {
  description: "Invalid request",
  content: { "application/json": { schema: ErrorSchema } },
};
const missing = {
  description: "Not found",
  content: { "application/json": { schema: ErrorSchema } },
};

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/budgets",
  request: { query: MonthQuery },
  responses: {
    200: {
      description: "Budgets for a month",
      content: { "application/json": { schema: BudgetsSchema } },
    },
    400: error,
  },
});

const putRoute = createRoute({
  method: "put",
  path: "/api/v1/budgets/{id}",
  request: {
    params: z.object({ id: z.string().min(1) }),
    body: {
      content: {
        "application/json": {
          schema: z.object({
            month: z.string(),
            amountCents: z.number().int().optional(),
            scope: z.enum(["this-month", "from-now-on"]).optional(),
            rollover: z
              .object({
                mode: z.enum(["on", "off", "reset"]),
                month: z.string(),
              })
              .optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Updated budgets",
      content: { "application/json": { schema: BudgetsSchema } },
    },
    400: error,
    404: missing,
  },
});

const applyRoute = createRoute({
  method: "post",
  path: "/api/v1/budgets/apply",
  request: {
    body: {
      content: {
        "application/json": {
          schema: z.object({
            month: z.string(),
            items: z.array(
              z.object({
                categoryId: z.string().min(1),
                amountCents: z.number().int(),
              }),
            ),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Budgets set from now on, as one change",
      content: { "application/json": { schema: BudgetsSchema } },
    },
    400: error,
    404: missing,
  },
});

const clearRoute = createRoute({
  method: "delete",
  path: "/api/v1/budgets/{id}",
  request: {
    params: z.object({ id: z.string().min(1) }),
    query: MonthQuery.extend({
      scope: z.enum(["this-month", "from-now-on"]),
    }),
  },
  responses: {
    200: {
      description: "Cleared budget",
      content: { "application/json": { schema: BudgetsSchema } },
    },
    400: error,
    404: missing,
  },
});

const rolloverRoute = createRoute({
  method: "patch",
  path: "/api/v1/categories/{id}/rollover",
  request: {
    params: z.object({ id: z.string().min(1) }),
    body: {
      content: {
        "application/json": {
          schema: z.object({
            mode: z.enum(["on", "off", "reset"]),
            month: z.string().optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Updated rollover",
      content: {
        "application/json": {
          schema: z.object({
            id: z.string(),
            groupId: z.string(),
            name: z.string(),
            emoji: z.string().nullable(),
            colour: z.string().nullable(),
            position: z.number().int(),
            excluded: z.boolean(),
            rolloverStartMonth: z.string().nullable(),
            batch: Batch,
          }),
        },
      },
    },
    400: error,
    404: missing,
  },
});

const windowSchema = z
  .object({
    months: z
      .number()
      .int()
      .refine((n) => [3, 6, 12].includes(n)),
  })
  .strict();
const averageGet = createRoute({
  method: "get",
  path: "/api/v1/spending-average",
  responses: {
    200: {
      description: "Spending average in months",
      content: {
        "application/json": { schema: windowSchema },
      },
    },
  },
});

const averagePatch = createRoute({
  method: "patch",
  path: "/api/v1/spending-average",
  request: {
    body: {
      required: true,
      content: {
        "application/json": { schema: windowSchema },
      },
    },
  },
  responses: {
    200: {
      description: "Updated spending average",
      content: {
        "application/json": {
          schema: windowSchema.extend({ batch: z.string().nullable() }),
        },
      },
    },
    400: error,
  },
});
const budgetingGet = createRoute({
  method: "get",
  path: "/api/v1/budgeting",
  responses: {
    200: {
      description: "Whether budgeting is off",
      content: {
        "application/json": { schema: z.object({ off: z.boolean() }) },
      },
    },
  },
});

const budgetingPatch = createRoute({
  method: "patch",
  path: "/api/v1/budgeting",
  request: {
    body: {
      content: {
        "application/json": { schema: z.object({ off: z.boolean() }) },
      },
    },
  },
  responses: {
    200: {
      description: "Updated budgeting switch",
      content: {
        "application/json": {
          schema: z.object({ off: z.boolean(), batch: Batch }),
        },
      },
    },
    400: error,
  },
});

const suggestionsRoute = createRoute({
  method: "get",
  path: "/api/v1/budgets/suggestions",
  request: { query: MonthQuery },
  responses: {
    200: {
      description: "Copy-forward suggestion, never applied",
      content: {
        "application/json": {
          schema: z.object({
            month: z.string(),
            months: z.array(z.string()),
            applied: z.boolean(),
            items: z.array(
              z.object({
                categoryId: z.string(),
                amountCents: z.number().int().nullable(),
              }),
            ),
          }),
        },
      },
    },
    400: error,
  },
});

export function registerBudgets(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  deps: AppDeps,
) {
  app.openapi(listRoute, (c) =>
    c.json(
      fromCatalog(() =>
        readBudgets(deps.db, c.req.valid("query").month, deps.today()),
      ),
      200,
    ),
  );
  app.openapi(suggestionsRoute, (c) =>
    c.json(
      fromCatalog(() =>
        budgetSuggestions(deps.db, c.req.valid("query").month, deps.today()),
      ),
      200,
    ),
  );
  app.openapi(putRoute, (c) =>
    c.json(
      fromCatalog(() =>
        setBudget(
          deps.db,
          c.req.valid("param").id,
          c.req.valid("json"),
          undefined,
          deps.today(),
        ),
      ),
      200,
    ),
  );
  app.openapi(applyRoute, (c) =>
    c.json(
      fromCatalog(() =>
        applyBudgets(deps.db, c.req.valid("json"), undefined, deps.today()),
      ),
      200,
    ),
  );
  app.openapi(clearRoute, (c) =>
    c.json(
      fromCatalog(() =>
        clearBudget(deps.db, c.req.valid("param").id, c.req.valid("query")),
      ),
      200,
    ),
  );
  app.openapi(rolloverRoute, (c) =>
    c.json(
      fromCatalog(() =>
        setRollover(
          deps.db,
          c.req.valid("param").id,
          c.req.valid("json"),
          deps.today(),
        ),
      ),
      200,
    ),
  );
  app.openapi(averageGet, (c) => c.json(readAverage(deps.db), 200));
  app.openapi(averagePatch, (c) =>
    c.json(
      fromCatalog(() => setAverage(deps.db, c.req.valid("json").months)),
      200,
    ),
  );
  app.openapi(budgetingGet, (c) => c.json(readBudgeting(deps.db), 200));
  app.openapi(budgetingPatch, (c) =>
    c.json(
      fromCatalog(() => setBudgeting(deps.db, c.req.valid("json").off)),
      200,
    ),
  );
}

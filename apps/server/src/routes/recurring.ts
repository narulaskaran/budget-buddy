import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import { CursorError } from "@budget-buddy/db/cursor";
import {
  addByHand,
  addFromTransaction,
  confirmRecurring,
  dismissRecurring,
  getRecurring,
  listRecurrings,
  listSuggestions,
  monthRecurring,
  matchOccurrence,
  skipOccurrence,
  stopRecurring,
  updateRecurring,
  RecurringError,
} from "@budget-buddy/db/recurring";
import type { AppDeps } from "../app.ts";
import { ApiError } from "../errors.ts";
import { ErrorSchema, PageQuery } from "./common.ts";
import { ScheduledSchema } from "./scheduled.ts";

const Interval = z.enum([
  "weekly",
  "biweekly",
  "semimonthly",
  "monthly",
  "quarterly",
  "yearly",
]);

const PriceChangeSchema = z
  .object({
    oldAmountCents: z.number().int(),
    newAmountCents: z.number().int(),
    date: z.string(),
  })
  .nullable();

const RecurringSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    merchant: z.string().nullable(),
    interval: Interval.nullable(),
    amountCents: z.number().int().nullable(),
    expectedCreditCents: z.number().int().nullable(),
    shareLeftOut: z.boolean().openapi({
      description:
        "The share is split off and left out of spending when the bill is paid, not waited for.",
    }),
    categoryId: z.string().nullable(),
    decision: z.enum(["suggested", "confirmed", "dismissed"]).nullable(),
    priceChanged: z.boolean(),
    priceChange: PriceChangeSchema,
    nextDate: z.string().nullable(),
    yearlyCostCents: z.number().int().nullable(),
    stopped: z.boolean(),
    ended: z.boolean(),
    varying: z.boolean(),
    yearlyIncomeCents: z.number().int().nullable(),
    chargeCategoryId: z.string().nullable(),
  })
  .openapi("Recurring");

const Batch = z.string().nullable();
const ChangedSchema = RecurringSchema.extend({ batch: Batch });
const OkSchema = z.object({ ok: z.literal(true), batch: Batch });

const ChargeSchema = z
  .object({
    transactionId: z.string(),
    accountId: z.string(),
    date: z.string(),
    amountCents: z.number().int(),
  })
  .openapi("RecurringCharge");

const OccurrenceSchema = z
  .object({
    id: z.string(),
    recurringId: z.string(),
    dueDate: z.string(),
    amountCents: z.number().int(),
    categoryId: z.string().nullable(),
    status: z.enum(["expected", "matched", "skipped", "overdue"]),
    matchedTransactionId: z.string().nullable(),
    credit: z.boolean(),
  })
  .openapi("RecurringOccurrence");

const DueSchema = OccurrenceSchema.extend({
  income: z.boolean(),
  name: z.string(),
  paidCents: z.number().int().nullable(),
  paidDate: z.string().nullable(),
});

const IdParam = z.object({
  id: z.string().uuid(),
});

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/recurrings",
  request: { query: PageQuery },
  responses: {
    200: {
      description: "Recurring bills and income",
      content: {
        "application/json": {
          schema: z.object({
            items: z.array(RecurringSchema),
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

const summaryRoute = createRoute({
  method: "get",
  path: "/api/v1/recurrings/summary",
  request: {
    query: z.object({
      month: z
        .string()
        .regex(/^(19|20)\d{2}-(0[1-9]|1[0-2])$/)
        .optional(),
    }),
  },
  responses: {
    200: {
      description: "Upcoming, paid and overdue occurrences for a month",
      content: {
        "application/json": {
          schema: z.object({
            month: z.string(),
            upcoming: z.array(DueSchema),
            paid: z.array(DueSchema),
            overdue: z.array(DueSchema),
            scheduled: z.array(ScheduledSchema),
            stillToComeCents: z.number().int(),
            yearly: z.object({
              items: z.array(
                z.object({
                  id: z.string(),
                  name: z.string(),
                  yearlyCostCents: z.number().int(),
                }),
              ),
              totalCents: z.number().int(),
              income: z.array(
                z.object({
                  id: z.string(),
                  name: z.string(),
                  yearlyIncomeCents: z.number().int(),
                }),
              ),
              incomeCents: z.number().int(),
            }),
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

const suggestionsRoute = createRoute({
  method: "get",
  path: "/api/v1/recurrings/suggestions",
  responses: {
    200: {
      description: "Suggested bills, why, and the charges behind them",
      content: {
        "application/json": {
          schema: z.object({
            items: z.array(
              RecurringSchema.extend({
                reason: z.string(),
                charges: z.array(ChargeSchema),
              }),
            ),
          }),
        },
      },
    },
  },
});

const getRoute = createRoute({
  method: "get",
  path: "/api/v1/recurrings/{id}",
  request: { params: IdParam },
  responses: {
    200: {
      description: "One recurring bill",
      content: {
        "application/json": {
          schema: RecurringSchema.extend({
            occurrences: z.array(OccurrenceSchema),
            charges: z.array(ChargeSchema),
          }),
        },
      },
    },
    404: {
      description: "Unknown recurring",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

const createRouteDef = createRoute({
  method: "post",
  path: "/api/v1/recurrings",
  request: {
    body: {
      content: {
        "application/json": {
          schema: z.union([
            z
              .object({
                transactionId: z.string().uuid(),
                interval: Interval.optional(),
              })
              .strict(),
            z
              .object({
                name: z.string().trim().min(1).max(200),
                amountCents: z.number().int(),
                interval: Interval,
                nextDate: z.string(),
                categoryId: z.string().uuid().nullable().optional(),
                expectedCreditCents: z.number().int().nullable().optional(),
              })
              .strict(),
          ]),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Created from a transaction, or by hand",
      content: { "application/json": { schema: ChangedSchema } },
    },
    400: {
      description: "Invalid body",
      content: { "application/json": { schema: ErrorSchema } },
    },
    404: {
      description: "Unknown transaction or category",
      content: { "application/json": { schema: ErrorSchema } },
    },
    409: {
      description: "Already linked",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/recurrings/{id}",
  request: {
    params: IdParam,
    body: {
      content: {
        "application/json": {
          schema: z
            .object({
              name: z.string().trim().min(1).max(200).optional(),
              categoryId: z.string().uuid().nullable().optional(),
              amountCents: z.number().int().optional(),
              interval: Interval.optional(),
              nextDate: z.string().optional(),
              expectedCreditCents: z.number().int().nullable().optional(),
              shareLeftOut: z.boolean().optional(),
            })
            .strict(),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Updated recurring",
      content: { "application/json": { schema: ChangedSchema } },
    },
    400: {
      description: "Invalid body",
      content: { "application/json": { schema: ErrorSchema } },
    },
    404: {
      description: "Unknown recurring",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

const confirmRoute = createRoute({
  method: "post",
  path: "/api/v1/recurrings/{id}/confirm",
  request: { params: IdParam },
  responses: {
    200: {
      description: "Confirmed suggestion",
      content: { "application/json": { schema: ChangedSchema } },
    },
    404: {
      description: "Unknown recurring",
      content: { "application/json": { schema: ErrorSchema } },
    },
    409: {
      description: "Dismissed",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});
const dismissRoute = createRoute({
  method: "post",
  path: "/api/v1/recurrings/{id}/dismiss",
  request: { params: IdParam },
  responses: {
    200: {
      description: "Dismissed",
      content: { "application/json": { schema: OkSchema } },
    },
    404: {
      description: "Unknown recurring",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});
const matchRoute = createRoute({
  method: "post",
  path: "/api/v1/recurring-occurrences/{id}/match",
  request: {
    params: IdParam,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({ transactionId: z.string().uuid() }),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Matched occurrence",
      content: { "application/json": { schema: OkSchema } },
    },
    409: {
      description: "Match unavailable",
      content: { "application/json": { schema: ErrorSchema } },
    },
    404: {
      description: "Unknown occurrence",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

const skipRoute = createRoute({
  method: "post",
  path: "/api/v1/recurring-occurrences/{id}/skip",
  request: { params: IdParam },
  responses: {
    200: {
      description: "Skipped occurrence",
      content: { "application/json": { schema: OkSchema } },
    },
    404: {
      description: "Unknown occurrence",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

const INVALID: Record<string, Record<string, string>> = {
  "Bad date": { nextDate: "Enter a valid date." },
  "Bad amount": { amountCents: "Enter an amount." },
  "Bad share": {
    expectedCreditCents: "Enter a share up to the bill’s amount.",
  },
  "Bad name": { name: "Enter a name." },
};

function missing(error: unknown): never {
  if (error instanceof RecurringError) {
    if (error.status === 400)
      throw new ApiError(
        400,
        "validation_error",
        "Check the highlighted fields.",
        INVALID[error.message],
      );
    if (error.status === 404)
      throw new ApiError(404, "not_found", "That category was not found.");
    if (error.status === 409)
      throw new ApiError(
        409,
        "conflict",
        error.message === "Dismissed"
          ? "That bill was dismissed."
          : "That transaction is already linked to a bill.",
      );
  }
  if (error instanceof Error && /Unknown/.test(error.message))
    throw new ApiError(404, "not_found", "That recurring bill was not found.");
  throw error;
}

export function registerRecurring(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  deps: AppDeps,
) {
  app.openapi(listRoute, (c) => {
    const query = c.req.valid("query");
    try {
      return c.json(
        listRecurrings(
          deps.db,
          {
            cursor: query.cursor,
            limit: query.limit ?? 50,
          },
          deps.today(),
        ),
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

  app.openapi(summaryRoute, (c) => {
    const month = c.req.valid("query").month ?? deps.today().slice(0, 7);
    return c.json(monthRecurring(deps.db, month, deps.today()), 200);
  });

  app.openapi(suggestionsRoute, (c) =>
    c.json({ items: listSuggestions(deps.db, deps.today()) }, 200),
  );

  app.openapi(getRoute, (c) => {
    const row = getRecurring(deps.db, c.req.valid("param").id, deps.today());
    if (!row)
      throw new ApiError(
        404,
        "not_found",
        "That recurring bill was not found.",
      );
    return c.json(row, 200);
  });

  app.openapi(createRouteDef, (c) => {
    const body = c.req.valid("json");
    try {
      const row =
        "transactionId" in body
          ? addFromTransaction(
              deps.db,
              body.transactionId,
              deps.today(),
              body.interval ?? "monthly",
            )
          : addByHand(deps.db, body, deps.today());
      return c.json(row, 200);
    } catch (error) {
      missing(error);
    }
  });

  app.openapi(patchRoute, (c) => {
    try {
      const row = updateRecurring(
        deps.db,
        c.req.valid("param").id,
        c.req.valid("json"),
        deps.today(),
      );
      return c.json(row, 200);
    } catch (error) {
      missing(error);
    }
  });

  app.openapi(confirmRoute, (c) => {
    try {
      return c.json(
        confirmRecurring(deps.db, c.req.valid("param").id, deps.today()),
        200,
      );
    } catch (error) {
      missing(error);
    }
  });

  app.openapi(dismissRoute, (c) => {
    try {
      const batch = dismissRecurring(
        deps.db,
        c.req.valid("param").id,
        deps.today(),
      );
      return c.json({ ok: true as const, batch }, 200);
    } catch (error) {
      missing(error);
    }
  });

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/recurrings/{id}/stop",
      request: { params: IdParam },
      responses: {
        200: {
          description: "Stopped",
          content: { "application/json": { schema: OkSchema } },
        },
        404: {
          description: "Unknown recurring",
          content: { "application/json": { schema: ErrorSchema } },
        },
      },
    }),
    (c) => {
      try {
        const batch = stopRecurring(
          deps.db,
          c.req.valid("param").id,
          deps.today(),
        );
        return c.json({ ok: true as const, batch }, 200);
      } catch (error) {
        missing(error);
      }
    },
  );

  app.openapi(matchRoute, (c) => {
    try {
      const batch = matchOccurrence(
        deps.db,
        c.req.valid("param").id,
        c.req.valid("json").transactionId,
        deps.today(),
      );
      return c.json({ ok: true as const, batch }, 200);
    } catch (error) {
      if (error instanceof RecurringError && error.status === 409)
        throw new ApiError(
          409,
          "conflict",
          error.message === "Occurrence unavailable"
            ? "This occurrence is already matched or skipped."
            : error.message === "Incompatible transaction"
              ? "Choose a posted payment in the same direction as the occurrence."
              : "This transaction is already matched.",
        );
      if (error instanceof Error && error.message === "Unknown transaction")
        throw new ApiError(404, "not_found", "Transaction unavailable.");
      missing(error);
    }
  });
  app.openapi(skipRoute, (c) => {
    try {
      const batch = skipOccurrence(
        deps.db,
        c.req.valid("param").id,
        deps.today(),
      );
      return c.json({ ok: true as const, batch }, 200);
    } catch (error) {
      missing(error);
    }
  });
}

import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import { listScheduled } from "@budget-buddy/db/scheduled";
import {
  ScheduledError,
  cancelScheduled,
  reconcileWith,
  scheduleCharge,
  updateScheduled,
  type Scheduled,
} from "@budget-buddy/db/scheduled-edits";
import type { AppDeps } from "../app.ts";
import { ApiError } from "../errors.ts";
import { ErrorSchema } from "./common.ts";

export const ScheduledSchema = z
  .object({
    id: z.string(),
    merchant: z.string(),
    amountCents: z.number().int().openapi({
      description: "What will be charged: negative, money going out.",
    }),
    dueDate: z.string().openapi({ description: "The day the bank takes it." }),
    state: z.enum(["expected", "missed", "matched", "cancelled"]).openapi({
      description:
        "Missed: past its date and a few days' grace, with nothing from the bank.",
    }),
    accountId: z.string().nullable(),
    categoryId: z.string().nullable(),
    note: z.string().nullable(),
    recurringId: z.string().nullable().openapi({
      description:
        "The bill this is the charge of: it stands in for its estimate.",
    }),
    billName: z.string().nullable(),
    matched: z
      .object({
        transactionId: z.string(),
        date: z.string(),
        amountCents: z.number().int(),
        merchant: z.string(),
      })
      .nullable(),
    daysLate: z.number().int().nullable(),
    possible: z
      .array(
        z.object({
          transactionId: z.string(),
          why: z.enum(["same-amount", "same-merchant", "both"]),
          date: z.string(),
          amountCents: z.number().int(),
          merchant: z.string(),
        }),
      )
      .openapi({
        description:
          "Transactions that might be it, best first. Offered, never matched by themselves.",
      }),
  })
  .openapi("ScheduledCharge");

const Changed = ScheduledSchema.extend({
  batch: z.string().nullable(),
  already: z.boolean().openapi({
    description: "The same charge was already scheduled, or nothing changed.",
  }),
});

const IdParam = z.object({ id: z.string().uuid() });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/scheduled-charges",
  request: {
    query: z.object({
      state: z
        .enum(["open", "expected", "missed", "matched", "cancelled", "all"])
        .optional()
        .openapi({
          description:
            "`open` (the default) is expected and missed. Cancelled ones are listed only by name or in `all`.",
        }),
    }),
  },
  responses: {
    200: {
      description: "Scheduled charges, soonest first",
      content: {
        "application/json": {
          schema: z.object({ items: z.array(ScheduledSchema) }),
        },
      },
    },
  },
});

const body = {
  merchant: z.string().trim().min(1).max(200),
  amountCents: z.number().int().openapi({
    description: "What will be charged, in cents: more than zero.",
  }),
  dueDate: z.string(),
  accountId: z.string().uuid().nullable().optional(),
  categoryId: z.string().uuid().nullable().optional(),
  recurringId: z.string().uuid().nullable().optional(),
  note: z.string().max(1000).nullable().optional(),
};

const createRouteDef = createRoute({
  method: "post",
  path: "/api/v1/scheduled-charges",
  request: {
    body: {
      content: { "application/json": { schema: z.object(body).strict() } },
    },
  },
  responses: {
    200: {
      description: "Scheduled, or already scheduled",
      content: { "application/json": { schema: Changed } },
    },
    400: {
      description: "Invalid body",
      content: { "application/json": { schema: ErrorSchema } },
    },
    404: {
      description: "Unknown account, category or bill",
      content: { "application/json": { schema: ErrorSchema } },
    },
    409: {
      description: "Another charge from that merchant is scheduled that week",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/scheduled-charges/{id}",
  request: {
    params: IdParam,
    body: {
      content: {
        "application/json": {
          schema: z
            .object({
              merchant: body.merchant.optional(),
              amountCents: body.amountCents.optional(),
              dueDate: body.dueDate.optional(),
              accountId: body.accountId,
              categoryId: body.categoryId,
              note: body.note,
            })
            .strict(),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Changed",
      content: { "application/json": { schema: Changed } },
    },
    400: {
      description: "Invalid body",
      content: { "application/json": { schema: ErrorSchema } },
    },
    404: {
      description: "Unknown charge, account or category",
      content: { "application/json": { schema: ErrorSchema } },
    },
    409: {
      description: "Taken back, or already matched",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

const cancelRoute = createRoute({
  method: "post",
  path: "/api/v1/scheduled-charges/{id}/cancel",
  request: { params: IdParam },
  responses: {
    200: {
      description: "Taken back",
      content: { "application/json": { schema: Changed } },
    },
    404: {
      description: "Unknown charge",
      content: { "application/json": { schema: ErrorSchema } },
    },
    409: {
      description: "Already matched to a transaction",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

const reconcileRoute = createRoute({
  method: "post",
  path: "/api/v1/scheduled-charges/{id}/reconcile",
  request: {
    params: IdParam,
    body: {
      content: {
        "application/json": {
          schema: z.object({ transactionId: z.string().uuid() }).strict(),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Matched to the transaction",
      content: { "application/json": { schema: Changed } },
    },
    400: {
      description: "Not a charge",
      content: { "application/json": { schema: ErrorSchema } },
    },
    404: {
      description: "Unknown charge or transaction",
      content: { "application/json": { schema: ErrorSchema } },
    },
    409: {
      description: "Taken back, or the transaction is already spoken for",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

/** Which field a refusal is about, so that the form can point at it. */
function field(message: string): Record<string, string> | undefined {
  if (/amount/i.test(message)) return { amountCents: message };
  if (/date/i.test(message)) return { dueDate: message };
  if (/merchant/i.test(message)) return { merchant: message };
  if (/note/i.test(message)) return { note: message };
  return undefined;
}

export function scheduledFailure(error: unknown): never {
  if (error instanceof ScheduledError) {
    if (error.status === 400)
      throw new ApiError(
        400,
        "validation_error",
        "Check the highlighted fields.",
        field(error.message),
      );
    if (error.status === 404)
      throw new ApiError(404, "not_found", error.message);
    throw new ApiError(409, "conflict", error.message);
  }
  throw error;
}

const flat = ({ charge, batch, already }: Scheduled) => ({
  ...charge,
  batch,
  already,
});

export function registerScheduled(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  deps: AppDeps,
) {
  app.openapi(listRoute, (c) => {
    const state = c.req.valid("query").state ?? "open";
    const states =
      state === "open"
        ? (["expected", "missed"] as const)
        : state === "all"
          ? (["expected", "missed", "matched", "cancelled"] as const)
          : ([state] as const);
    return c.json(
      { items: listScheduled(deps.db, deps.today(), { states }) },
      200,
    );
  });

  app.openapi(createRouteDef, (c) => {
    try {
      return c.json(
        flat(
          scheduleCharge(
            deps.db,
            c.req.valid("json"),
            { actor: "user" },
            deps.today(),
          ),
        ),
        200,
      );
    } catch (error) {
      scheduledFailure(error);
    }
  });

  app.openapi(patchRoute, (c) => {
    try {
      return c.json(
        flat(
          updateScheduled(
            deps.db,
            c.req.valid("param").id,
            c.req.valid("json"),
            { actor: "user" },
            deps.today(),
          ),
        ),
        200,
      );
    } catch (error) {
      scheduledFailure(error);
    }
  });

  app.openapi(cancelRoute, (c) => {
    try {
      return c.json(
        flat(
          cancelScheduled(
            deps.db,
            c.req.valid("param").id,
            { actor: "user" },
            deps.today(),
          ),
        ),
        200,
      );
    } catch (error) {
      scheduledFailure(error);
    }
  });

  app.openapi(reconcileRoute, (c) => {
    try {
      return c.json(
        flat(
          reconcileWith(
            deps.db,
            c.req.valid("param").id,
            c.req.valid("json").transactionId,
            { actor: "user" },
            deps.today(),
          ),
        ),
        200,
      );
    } catch (error) {
      scheduledFailure(error);
    }
  });
}

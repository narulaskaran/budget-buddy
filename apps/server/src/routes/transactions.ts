import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import { CursorError } from "@budget-buddy/db/cursor";
import {
  FilterError,
  filterText,
  parseFilter,
  parseFilterQuery,
} from "@budget-buddy/db/filters";
import {
  PaymentError,
  choosePayment,
  filePart,
} from "@budget-buddy/db/payments";
import {
  TransactionError,
  applyBulk,
  clearSplits,
  getTransaction,
  listTransactions,
  patchTransaction,
  previewBulk,
  setSplits,
  transactionTotals,
  undoBatch,
} from "@budget-buddy/db/transactions";
import type { AppDeps } from "../app.ts";
import { ApiError } from "../errors.ts";
import { ErrorSchema, PageQuery, SuggestionSchema } from "./common.ts";

export const FilterQuery = PageQuery.extend({
  filters: z.string().optional(),
  search: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  date: z.string().optional(),
  accounts: z.string().optional(),
  categories: z.string().optional(),
  groups: z.string().optional(),
  tags: z.string().optional(),
  minAmount: z.string().optional(),
  maxAmount: z.string().optional(),
  types: z.string().optional(),
  pending: z.string().optional(),
  excluded: z.string().optional(),
  needsReview: z.string().optional(),
  uncategorized: z.string().optional(),
  "not.search": z.string().optional(),
  "not.accounts": z.string().optional(),
  "not.categories": z.string().optional(),
  "not.groups": z.string().optional(),
  "not.tags": z.string().optional(),
  "not.types": z.string().optional(),
  "not.pending": z.string().optional(),
  "not.excluded": z.string().optional(),
  "not.needsReview": z.string().optional(),
  "not.uncategorized": z.string().optional(),
  "not.dates": z.string().optional(),
  "not.amount": z.string().optional(),
}).strict();

const NoQuery = z.object({}).strict();

const PaymentPart = z.object({
  id: z.string(),
  kind: z.enum(["paid", "received", "cash-out"]),
  person: z.string().nullable(),
  note: z.string().nullable(),
  amountCents: z.number().int(),
  date: z.string(),
});
const LinePayment = z
  .object({
    payment: PaymentPart.nullable(),
    parts: z
      .array(PaymentPart.extend({ categoryId: z.string().nullable() }))
      .openapi({
        description:
          "For money sent from Venmo to the bank: what came in, and was spent, since the time before.",
      }),
    exact: z
      .boolean()
      .openapi({ description: "Whether the parts add up to it." }),
    filed: z.boolean().openapi({
      description:
        "Whether the transaction is split into the parts, so that each one’s category can be picked.",
    }),
    choices: z.array(PaymentPart).openapi({
      description: "Payments this could be, while that is not settled.",
    }),
    declined: z
      .boolean()
      .openapi({ description: "The user said it is none of them." }),
  })
  .openapi("LinePayment");
const bankNote = z.string().nullable().openapi({
  description: "What a payment was for, from the payment app’s own email.",
});

const ListItem = z
  .object({
    id: z.string(),
    date: z.string(),
    amountCents: z.number().int(),
    merchant: z.string(),
    description: z.string(),
    accountId: z.string(),
    currency: z.string(),
    categoryId: z.string().nullable(),
    categorySource: z.string(),
    type: z.string().nullable(),
    pending: z.boolean(),
    excluded: z.boolean(),
    needsReview: z.boolean(),
    reviewed: z.boolean(),
    notes: z.string().nullable(),
    bankNote,
    spreadMonths: z.number().int(),
    tags: z.array(z.object({ id: z.string(), name: z.string() })),
    typeReason: z.string().nullable(),
    splits: z.array(
      z.object({
        categoryId: z.string().nullable(),
        amountCents: z.number().int(),
      }),
    ),
    recurring: z.boolean(),
  })
  .openapi("TransactionListItem");

const Totals = z
  .object({
    count: z.number().int(),
    moneyInCents: z.number().int(),
    moneyOutCents: z.number().int(),
    netCents: z.number().int(),
    netSpendCents: z.number().int(),
    foreignCount: z.number().int(),
    filters: z.string(),
  })
  .openapi("TransactionTotals");

const PatchBody = z
  .object({
    categoryId: z.string().nullable().optional(),
    merchant: z.string().nullable().optional(),
    notes: z.string().nullable().optional(),
    tags: z.array(z.string()).optional(),
    type: z.enum(["regular", "income", "transfer"]).nullable().optional(),
    excluded: z.boolean().nullable().optional(),
    reviewed: z.boolean().nullable().optional(),
    spreadMonths: z
      .union([z.literal(1), z.literal(3), z.literal(6), z.literal(12)])
      .optional(),
  })
  .strict();

const SplitPart = z.object({
  id: z.string().optional(),
  categoryId: z.string().nullable(),
  amountCents: z.number().int(),
  excluded: z.boolean().optional(),
});

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/transactions",
  request: { query: FilterQuery },
  responses: {
    200: {
      description: "Transactions, newest first",
      content: {
        "application/json": {
          schema: z.object({
            items: z.array(ListItem),
            nextCursor: z.string().nullable(),
            filters: z.string(),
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

const totalsRoute = createRoute({
  method: "get",
  path: "/api/v1/transactions/totals",
  request: { query: FilterQuery },
  responses: {
    200: {
      description: "Totals for the same filters",
      content: { "application/json": { schema: Totals } },
    },
    400: {
      description: "Invalid query",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

const TransactionDetail = z
  .object({
    id: z.string(),
    date: z.string(),
    amountCents: z.number().int(),
    merchant: z.string(),
    merchantSource: z.string(),
    bankMerchant: z.string().openapi({
      description: "What the bank calls the merchant, whatever name is shown.",
    }),
    description: z.string(),
    notes: z.string().nullable(),
    bankNote,
    accountId: z.string(),
    currency: z.string(),
    categoryId: z.string().nullable(),
    categorySource: z.string(),
    userType: z.string().nullable(),
    ruleType: z.string().nullable(),
    type: z.string().nullable(),
    typeReason: z.string().nullable(),
    pending: z.boolean(),
    excluded: z.boolean(),
    needsReview: z.boolean(),
    reviewed: z.boolean(),
    spreadMonths: z.number().int(),
    refundOf: z.string().nullable(),
    plaidPrimary: z.string().nullable(),
    plaidDetailed: z.string().nullable(),
    splits: z.array(
      z.object({
        id: z.string(),
        categoryId: z.string().nullable(),
        amountCents: z.number().int(),
        excluded: z.boolean(),
        flagged: z.boolean(),
      }),
    ),
    tags: z.array(z.object({ id: z.string(), name: z.string() })),
    pair: z
      .object({
        id: z.string(),
        partnerId: z.string(),
        derived: z.boolean(),
      })
      .nullable(),
    recurring: z
      .object({
        id: z.string(),
        recurringId: z.string(),
        name: z.string(),
        dueDate: z.string(),
        status: z.string(),
        amountCents: z.number().int(),
      })
      .nullable(),
    authorizedDate: z.string().nullable(),
    refunds: z.array(z.object({ id: z.string() })),
    venmo: LinePayment.nullable(),
    suggestion: SuggestionSchema.nullable(),
    history: z.array(
      z.object({
        batchId: z.string(),
        at: z.string(),
        shared: z.boolean(),
        actor: z.string(),
        agent: z.string().nullable(),
        entity: z.string(),
        rowId: z.string(),
        field: z.string(),
        before: z.string(),
        after: z.string(),
      }),
    ),
  })
  .openapi("TransactionDetail");

const oneRoute = createRoute({
  method: "get",
  path: "/api/v1/transactions/{id}",
  request: { params: z.object({ id: z.string() }), query: NoQuery },
  responses: {
    200: {
      description: "One transaction in full",
      content: { "application/json": { schema: TransactionDetail } },
    },
    404: {
      description: "Missing",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/transactions/{id}",
  request: {
    params: z.object({ id: z.string() }),
    query: NoQuery,
    body: { content: { "application/json": { schema: PatchBody } } },
  },
  responses: {
    200: {
      description: "Updated",
      content: {
        "application/json": {
          schema: z.object({ id: z.string(), batch: z.string().nullable() }),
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

const previewRoute = createRoute({
  method: "post",
  path: "/api/v1/transactions/bulk-preview",
  request: {
    query: NoQuery,
    body: {
      content: {
        "application/json": {
          schema: z
            .object({
              ids: z.array(z.string()).optional(),
              filters: z.unknown().optional(),
            })
            .strict(),
        },
      },
    },
  },
  responses: {
    200: {
      description: "How many rows a bulk edit would change",
      content: {
        "application/json": {
          schema: z.object({
            count: z.number().int(),
            ids: z.array(z.string()),
          }),
        },
      },
    },
    400: {
      description: "Invalid",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

const bulkRoute = createRoute({
  method: "post",
  path: "/api/v1/transactions/bulk",
  request: {
    query: NoQuery,
    body: {
      content: {
        "application/json": {
          schema: PatchBody.extend({
            ids: z.array(z.string()).optional(),
            filters: z.unknown().optional(),
            count: z.number().int(),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Bulk edit applied",
      content: {
        "application/json": {
          schema: z.object({
            count: z.number().int(),
            batch: z.string().nullable(),
          }),
        },
      },
    },
    400: {
      description: "Invalid",
      content: { "application/json": { schema: ErrorSchema } },
    },
    409: {
      description: "Count changed",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

const splitsRoute = createRoute({
  method: "put",
  path: "/api/v1/transactions/{id}/splits",
  request: {
    params: z.object({ id: z.string() }),
    query: NoQuery,
    body: {
      content: {
        "application/json": {
          schema: z.object({ parts: z.array(SplitPart) }).strict(),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Splits saved",
      content: {
        "application/json": {
          schema: z.object({ id: z.string(), batch: z.string() }),
        },
      },
    },
    400: {
      description: "Invalid",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

const venmoRoute = createRoute({
  method: "put",
  path: "/api/v1/transactions/{id}/venmo",
  request: {
    params: z.object({ id: z.string() }),
    query: NoQuery,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z
            .object({
              paymentId: z
                .string()
                .nullable()
                .openapi({ description: "Null says it is none of them." }),
            })
            .strict(),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Which payment this is",
      content: { "application/json": { schema: z.object({ id: z.string() }) } },
    },
    404: {
      description: "Missing",
      content: { "application/json": { schema: ErrorSchema } },
    },
    409: {
      description: "The payment is another transaction",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

const venmoPartRoute = createRoute({
  method: "put",
  path: "/api/v1/transactions/{id}/venmo/{paymentId}",
  description:
    "What one payment inside a transfer from Venmo was for. Payments with the same note follow.",
  request: {
    params: z.object({ id: z.string(), paymentId: z.string() }),
    query: NoQuery,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({ categoryId: z.string() }).strict(),
        },
      },
    },
  },
  responses: {
    200: {
      description: "The category is set",
      content: { "application/json": { schema: z.object({ id: z.string() }) } },
    },
    404: {
      description: "Missing",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

const clearSplitsRoute = createRoute({
  method: "delete",
  path: "/api/v1/transactions/{id}/splits",
  request: { params: z.object({ id: z.string() }), query: NoQuery },
  responses: {
    200: {
      description: "Splits removed",
      content: {
        "application/json": {
          schema: z.object({ id: z.string(), batch: z.string() }),
        },
      },
    },
    404: {
      description: "Missing",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

const undoRoute = createRoute({
  method: "post",
  path: "/api/v1/undo",
  request: {
    query: NoQuery,
    body: {
      content: {
        "application/json": {
          schema: z.object({ batchId: z.string() }).strict(),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Undo result",
      content: {
        "application/json": {
          schema: z.object({
            batch: z.string(),
            skipped: z.array(
              z.object({
                entity: z.string(),
                rowId: z.string(),
                field: z.string(),
                reason: z.string(),
              }),
            ),
            left: z
              .array(
                z.object({
                  subject: z.string(),
                  what: z.string(),
                  why: z.string(),
                }),
              )
              .openapi({
                description:
                  "The first 50 of what was skipped, said for a reader.",
              }),
          }),
        },
      },
    },
    404: {
      description: "Missing",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

export function registerTransactions(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  deps: AppDeps,
) {
  app.openapi(listRoute, (c) => {
    try {
      const query = c.req.valid("query") as Record<string, string | undefined>;
      const filter = parseFilterQuery(query);
      const page = listTransactions(deps.db, filter, {
        cursor: query.cursor,
        limit: query.limit ? Number(query.limit) : 50,
      });
      return c.json({ ...page, filters: filterText(filter) }, 200);
    } catch (error) {
      throw asApi(error);
    }
  });

  app.openapi(totalsRoute, (c) => {
    try {
      const query = c.req.valid("query") as Record<string, string | undefined>;
      const filter = parseFilterQuery(query);
      return c.json(
        { ...transactionTotals(deps.db, filter), filters: filterText(filter) },
        200,
      );
    } catch (error) {
      throw asApi(error);
    }
  });

  app.openapi(previewRoute, (c) => {
    try {
      const body = c.req.valid("json");
      return c.json(
        previewBulk(deps.db, {
          ids: body.ids,
          filter:
            body.filters === undefined ? undefined : parseFilter(body.filters),
        }),
        200,
      );
    } catch (error) {
      throw asApi(error);
    }
  });

  app.openapi(bulkRoute, (c) => {
    try {
      const body = c.req.valid("json");
      const { ids, filters, count, ...patch } = body;
      return c.json(
        applyBulk(
          deps.db,
          {
            ids,
            filter: filters === undefined ? undefined : parseFilter(filters),
          },
          count,
          patch,
        ),
        200,
      );
    } catch (error) {
      throw asApi(error);
    }
  });

  app.openapi(oneRoute, (c) => {
    try {
      return c.json(getTransaction(deps.db, c.req.valid("param").id), 200);
    } catch (error) {
      throw asApi(error);
    }
  });

  app.openapi(patchRoute, (c) => {
    try {
      return c.json(
        patchTransaction(deps.db, c.req.valid("param").id, c.req.valid("json")),
        200,
      );
    } catch (error) {
      throw asApi(error);
    }
  });

  app.openapi(splitsRoute, (c) => {
    try {
      return c.json(
        setSplits(deps.db, c.req.valid("param").id, c.req.valid("json").parts),
        200,
      );
    } catch (error) {
      throw asApi(error);
    }
  });

  app.openapi(venmoRoute, (c) => {
    try {
      const { id } = c.req.valid("param");
      choosePayment(deps.db, id, c.req.valid("json").paymentId, deps.today());
      return c.json({ id }, 200);
    } catch (error) {
      throw asApi(error);
    }
  });

  app.openapi(venmoPartRoute, (c) => {
    try {
      const { id, paymentId } = c.req.valid("param");
      const { categoryId } = c.req.valid("json");
      filePart(deps.db, id, paymentId, categoryId, deps.today());
      return c.json({ id }, 200);
    } catch (error) {
      throw asApi(error);
    }
  });

  app.openapi(clearSplitsRoute, (c) => {
    try {
      return c.json(clearSplits(deps.db, c.req.valid("param").id), 200);
    } catch (error) {
      throw asApi(error);
    }
  });

  app.openapi(undoRoute, (c) => {
    try {
      return c.json(
        undoBatch(
          deps.db,
          c.req.valid("json").batchId,
          undefined,
          deps.today(),
        ),
        200,
      );
    } catch (error) {
      throw asApi(error);
    }
  });
}

export function asApi(error: unknown): never {
  if (error instanceof ApiError) throw error;
  if (error instanceof CursorError)
    throw new ApiError(
      400,
      "validation_error",
      "Check the highlighted fields.",
      { cursor: "Enter a valid cursor." },
    );
  if (error instanceof FilterError)
    throw new ApiError(
      400,
      "validation_error",
      "Check the highlighted fields.",
      { [error.field]: error.message },
    );
  if (error instanceof TransactionError || error instanceof PaymentError)
    throw new ApiError(
      error.status,
      error.status === 404
        ? "not_found"
        : error.status === 409
          ? "conflict"
          : "validation_error",
      error.message,
      error instanceof TransactionError && error.field
        ? { [error.field]: error.message }
        : undefined,
    );
  throw error;
}

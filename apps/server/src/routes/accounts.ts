import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import {
  ACCOUNT_KINDS,
  AccountError,
  createManualAccount,
  getAccount,
  listAccountGroups,
  listAccounts,
  setManualBalance,
  updateAccount,
} from "@budget-buddy/db/accounts";
import { listBalances } from "@budget-buddy/db/balances";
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
    displayName: z.string().nullable(),
    closedDate: z.string().nullable(),
    hidden: z.boolean(),
    manual: z.boolean(),
    mask: z.string().nullable(),
    currency: z.string(),
    balanceCents: Money,
    availableBalanceCents: Money,
    creditLimitCents: Money,
    utilisation: z.number().nullable(),
    asOf: z.string().nullable(),
    estimated: z.boolean(),
  })
  .openapi("Account");

const NoticeSchema = z
  .object({
    foreignAccountIds: z.array(z.string()),
    unknownAccountIds: z.array(z.string()),
    foreignCurrencies: z.boolean(),
  })
  .openapi("AccountNotice");

const FlagQuery = z.enum(["true", "false"]).optional();

const accountsRoute = createRoute({
  method: "get",
  path: "/api/v1/accounts",
  request: {
    query: PageQuery.extend({
      includeClosed: FlagQuery,
      includeHidden: FlagQuery,
    }),
  },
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

const groupsRoute = createRoute({
  method: "get",
  path: "/api/v1/account-groups",
  request: {
    query: z.object({
      includeClosed: FlagQuery,
      includeHidden: FlagQuery,
    }),
  },
  responses: {
    200: {
      description: "Accounts grouped by kind",
      content: {
        "application/json": {
          schema: z.object({
            groups: z.array(
              z.object({
                kind: z.string(),
                items: z.array(AccountSchema),
              }),
            ),
            notice: NoticeSchema,
          }),
        },
      },
    },
  },
});

const accountRoute = createRoute({
  method: "get",
  path: "/api/v1/accounts/{id}",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: {
      description: "One account",
      content: { "application/json": { schema: AccountSchema } },
    },
    404: {
      description: "Missing account",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

const createRouteDef = createRoute({
  method: "post",
  path: "/api/v1/accounts",
  request: {
    body: {
      content: {
        "application/json": {
          schema: z.object({
            kind: z.enum(ACCOUNT_KINDS),
            name: z.string(),
            currency: z.string().optional(),
            balanceCents: z.number().int().nullable().optional(),
            asOf: z.string().nullable().optional(),
            creditLimitCents: z.number().int().nullable().optional(),
          }),
        },
      },
    },
  },
  responses: {
    201: {
      description: "Manual account created",
      content: {
        "application/json": {
          schema: z.object({ account: AccountSchema, batch: z.string() }),
        },
      },
    },
    400: {
      description: "Invalid body",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/accounts/{id}",
  request: {
    params: z.object({ id: z.string() }),
    body: {
      content: {
        "application/json": {
          schema: z.object({
            userName: z.string().nullable().optional(),
            hidden: z.boolean().optional(),
            closed: z.boolean().optional(),
            closedDate: z.string().nullable().optional(),
            name: z.string().optional(),
            kind: z.enum(ACCOUNT_KINDS).optional(),
            currency: z.string().optional(),
            creditLimitCents: z.number().int().nullable().optional(),
            balanceCents: z.number().int().nullable().optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Account updated",
      content: {
        "application/json": {
          schema: z.object({ account: AccountSchema, batch: z.string() }),
        },
      },
    },
    400: {
      description: "Invalid body",
      content: { "application/json": { schema: ErrorSchema } },
    },
    404: {
      description: "Missing account",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

const balancesRoute = createRoute({
  method: "get",
  path: "/api/v1/accounts/{id}/balances",
  request: {
    params: z.object({ id: z.string() }),
    query: z.object({
      from: z.string().optional(),
      to: z.string().optional(),
      interval: z.enum(["day", "week", "month"]).optional(),
    }),
  },
  responses: {
    200: {
      description: "Dated balances",
      content: {
        "application/json": {
          schema: z.object({
            items: z.array(
              z.object({
                date: z.string(),
                balanceCents: Money,
                estimated: z.boolean(),
              }),
            ),
            change: z
              .object({
                fromDate: z.string(),
                toDate: z.string(),
                cents: z.number().int(),
              })
              .nullable(),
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

const putBalanceRoute = createRoute({
  method: "put",
  path: "/api/v1/accounts/{id}/balances",
  request: {
    params: z.object({ id: z.string() }),
    body: {
      content: {
        "application/json": {
          schema: z.object({
            date: z.string(),
            balanceCents: z.number().int().nullable(),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Manual balance saved",
      content: {
        "application/json": {
          schema: z.object({ account: AccountSchema, batch: z.string() }),
        },
      },
    },
    400: {
      description: "Invalid body",
      content: { "application/json": { schema: ErrorSchema } },
    },
    404: {
      description: "Missing account",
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
          includeClosed: query.includeClosed !== "false",
          includeHidden: query.includeHidden === "true",
        }),
        200,
      );
    } catch (error) {
      throwCursor(error);
    }
  });

  app.openapi(groupsRoute, (c) => {
    const query = c.req.valid("query");
    return c.json(
      listAccountGroups(deps.db, {
        includeClosed: query.includeClosed !== "false",
        includeHidden: query.includeHidden === "true",
      }),
      200,
    );
  });

  app.openapi(accountRoute, (c) => {
    try {
      return c.json(getAccount(deps.db, c.req.valid("param").id), 200);
    } catch (error) {
      throwAccount(error);
    }
  });

  app.openapi(createRouteDef, (c) => {
    try {
      const created = createManualAccount(
        deps.db,
        c.req.valid("json"),
        deps.today(),
      );
      return c.json(created, 201);
    } catch (error) {
      throwAccount(error);
    }
  });

  app.openapi(patchRoute, (c) => {
    const body = c.req.valid("json");
    if (body.balanceCents !== undefined)
      throw new ApiError(
        400,
        "validation_error",
        "Bank data cannot be overwritten.",
        {
          balanceCents: "Use a dated balance on a manual account.",
        },
      );
    try {
      return c.json(
        updateAccount(deps.db, c.req.valid("param").id, body, deps.today()),
        200,
      );
    } catch (error) {
      throwAccount(error);
    }
  });

  app.openapi(balancesRoute, (c) => {
    try {
      return c.json(
        listBalances(deps.db, c.req.valid("param").id, {
          ...c.req.valid("query"),
          today: deps.today(),
        }),
        200,
      );
    } catch (error) {
      throwAccount(error);
    }
  });

  app.openapi(putBalanceRoute, (c) => {
    try {
      return c.json(
        setManualBalance(deps.db, c.req.valid("param").id, c.req.valid("json")),
        200,
      );
    } catch (error) {
      throwAccount(error);
    }
  });
}

export function throwAccount(error: unknown): never {
  if (error instanceof AccountError)
    throw new ApiError(
      error.status,
      error.status === 404 ? "not_found" : "validation_error",
      error.message,
      error.fields,
    );
  throw error;
}

function throwCursor(error: unknown): never {
  if (error instanceof CursorError)
    throw new ApiError(
      400,
      "validation_error",
      "Check the highlighted fields.",
      { cursor: "Enter a valid cursor." },
    );
  throwAccount(error);
}

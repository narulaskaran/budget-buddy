import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import { CursorError } from "@budget-buddy/db/cursor";
import {
  RULE_FIELDS,
  RULE_OPERATORS,
  RuleError,
  applyHistory,
  countRules,
  createRule,
  createRuleOverHistory,
  deleteRule,
  getRule,
  listRules,
  previewRules,
  reorderRules,
  updateRule,
} from "@budget-buddy/db/rules";
import type { AppDeps } from "../app.ts";
import { ApiError } from "../errors.ts";
import { ErrorSchema, PageQuery } from "./common.ts";

const Condition = z
  .object({
    field: z.enum(RULE_FIELDS),
    op: z.enum(RULE_OPERATORS),
    value: z.union([
      z.string(),
      z.number().int(),
      z
        .object({
          minCents: z.number().int().optional(),
          maxCents: z.number().int().optional(),
        })
        .strict(),
    ]),
    not: z.boolean().optional(),
  })
  .strict()
  .openapi("RuleCondition");

const Conditions = z
  .union([
    z.object({ all: z.array(Condition) }).strict(),
    z.object({ any: z.array(Condition) }).strict(),
  ])
  .openapi("RuleConditions");

const Actions = z
  .object({
    categoryId: z.string().optional(),
    type: z.enum(["regular", "income", "transfer"]).optional(),
    merchant: z.string().optional(),
    tags: z.array(z.string()).optional(),
    note: z.string().optional(),
    excluded: z.boolean().optional(),
    reviewed: z.boolean().optional(),
  })
  .strict()
  .openapi("RuleActions");

const definition = {
  name: z.string(),
  conditions: Conditions,
  actions: Actions,
  stop: z.boolean().optional(),
  enabled: z.boolean().optional(),
};

const RuleSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    priority: z.number().int(),
    conditions: Conditions,
    actions: Actions,
    stop: z.boolean(),
    enabled: z.boolean(),
    offReason: z.string().nullable(),
  })
  .openapi("Rule");

const Values = z
  .object({
    merchant: z.string(),
    categoryId: z.string().nullable(),
    type: z.string().nullable(),
    note: z.string().nullable(),
    excluded: z.boolean(),
    reviewed: z.boolean(),
    tagIds: z.array(z.string()),
  })
  .openapi("RuleValues");

const Sample = z
  .object({
    id: z.string(),
    date: z.string(),
    amountCents: z.number().int(),
    description: z.string(),
    before: Values,
    after: Values,
    held: z
      .array(
        z.enum([
          "category",
          "merchant",
          "notes",
          "excluded",
          "reviewed",
          "type",
          "tags",
          "split",
        ]),
      )
      .openapi({
        description:
          "What the rule leaves alone because the user has set it on this transaction.",
      }),
    matched: z.boolean().openapi({
      description: "Whether the previewed rule itself matches it.",
    }),
  })
  .openapi("RuleSample");

const Preview = z
  .object({
    count: z.number().int(),
    protectedCount: z.number().int(),
    matchCount: z.number().int().nullable().openapi({
      description:
        "Transactions the draft matches, changed or not. Null without a draft.",
    }),
    matchChanged: z.number().int().nullable().openapi({
      description: "How many of the draft's matches would change.",
    }),
    matchHeld: z.number().int().nullable().openapi({
      description:
        "On how many of the draft's matches something the user set is left alone.",
    }),
    sample: z.array(Sample),
    heldSample: z.array(Sample),
    token: z.string(),
  })
  .openapi("RulePreview");

const NoQuery = z.object({}).strict();
const IdParam = z.object({ id: z.string() });
const Saved = z.object({ id: z.string(), batch: z.string() });

const json = <T extends z.ZodType>(schema: T) => ({
  content: { "application/json": { schema } },
});
const ok = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  ...json(schema),
});
const invalid = ok("Invalid", ErrorSchema);
const missing = ok("Missing", ErrorSchema);

const countsRoute = createRoute({
  method: "get",
  path: "/api/v1/rules/counts",
  request: { query: NoQuery },
  responses: {
    200: ok(
      "For each rule that is on: how many transactions match it, and on how many what it sets is what stands",
      z.object({
        items: z.array(
          z.object({
            id: z.string(),
            matched: z.number().int(),
            applied: z.number().int(),
          }),
        ),
      }),
    ),
  },
});

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/rules",
  request: { query: PageQuery.strict() },
  responses: {
    200: ok(
      "Rules in the order they run",
      z.object({
        items: z.array(RuleSchema),
        nextCursor: z.string().nullable(),
      }),
    ),
    400: invalid,
  },
});

const oneRoute = createRoute({
  method: "get",
  path: "/api/v1/rules/{id}",
  request: { params: IdParam, query: NoQuery },
  responses: { 200: ok("One rule", RuleSchema), 404: missing },
});

const createDef = createRoute({
  method: "post",
  path: "/api/v1/rules",
  request: {
    query: NoQuery,
    body: json(
      z
        .object({
          ...definition,
          token: z.string().optional().openapi({
            description:
              "From a preview of this rule. Also applies the rules to history, in the same batch.",
          }),
        })
        .strict(),
    ),
  },
  responses: {
    200: ok(
      "Created, and how many transactions changed with it",
      Saved.extend({ count: z.number().int() }),
    ),
    400: invalid,
    409: ok("Data changed since the preview", ErrorSchema),
  },
});

const updateDef = createRoute({
  method: "patch",
  path: "/api/v1/rules/{id}",
  request: {
    params: IdParam,
    query: NoQuery,
    body: json(z.object(definition).partial().strict()),
  },
  responses: {
    200: ok(
      "Updated",
      z.object({ id: z.string(), batch: z.string().nullable() }),
    ),
    400: invalid,
    404: missing,
  },
});

const deleteDef = createRoute({
  method: "delete",
  path: "/api/v1/rules/{id}",
  request: { params: IdParam, query: NoQuery },
  responses: { 200: ok("Deleted", Saved), 404: missing },
});

const orderRoute = createRoute({
  method: "put",
  path: "/api/v1/rules/order",
  request: {
    query: NoQuery,
    body: json(z.object({ ids: z.array(z.string()) }).strict()),
  },
  responses: {
    200: ok("Reordered", z.object({ batch: z.string() })),
    400: invalid,
  },
});

const previewRoute = createRoute({
  method: "post",
  path: "/api/v1/rules/preview",
  request: {
    query: NoQuery,
    body: json(
      z
        .object({
          rule: z
            .object({
              ...definition,
              id: z.string().optional(),
              name: z.string().optional(),
            })
            .strict()
            .optional(),
        })
        .strict(),
    ),
  },
  responses: {
    200: ok("What applying to history would change", Preview),
    400: invalid,
    404: missing,
  },
});

const applyRoute = createRoute({
  method: "post",
  path: "/api/v1/rules/apply",
  request: {
    query: NoQuery,
    body: json(z.object({ token: z.string() }).strict()),
  },
  responses: {
    200: ok(
      "Applied as one batch",
      z.object({ count: z.number().int(), batch: z.string().nullable() }),
    ),
    409: ok("Data changed since the preview", ErrorSchema),
  },
});

export function registerRules(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  deps: AppDeps,
) {
  app.openapi(listRoute, (c) => {
    const query = c.req.valid("query");
    return run(() =>
      c.json(
        listRules(deps.db, { cursor: query.cursor, limit: query.limit ?? 50 }),
        200,
      ),
    );
  });
  // Before the route for one rule, which would take "counts" for an id.
  app.openapi(countsRoute, (c) =>
    c.json(
      {
        items: [...countRules(deps.db)].map(([id, count]) => ({
          id,
          ...count,
        })),
      },
      200,
    ),
  );
  app.openapi(oneRoute, (c) =>
    run(() => c.json(getRule(deps.db, c.req.valid("param").id), 200)),
  );
  app.openapi(createDef, (c) =>
    run(() => {
      const { token, ...rule } = c.req.valid("json");
      return c.json(
        token === undefined
          ? { ...createRule(deps.db, rule), count: 0 }
          : createRuleOverHistory(deps.db, rule, token),
        200,
      );
    }),
  );
  app.openapi(updateDef, (c) =>
    run(() =>
      c.json(
        updateRule(deps.db, c.req.valid("param").id, c.req.valid("json")),
        200,
      ),
    ),
  );
  app.openapi(deleteDef, (c) =>
    run(() => c.json(deleteRule(deps.db, c.req.valid("param").id), 200)),
  );
  app.openapi(orderRoute, (c) =>
    run(() => c.json(reorderRules(deps.db, c.req.valid("json").ids), 200)),
  );
  app.openapi(previewRoute, (c) =>
    run(() => c.json(previewRules(deps.db, c.req.valid("json").rule), 200)),
  );
  app.openapi(applyRoute, (c) =>
    run(() => c.json(applyHistory(deps.db, c.req.valid("json").token), 200)),
  );
}

function run<T>(handler: () => T): T {
  try {
    return handler();
  } catch (error) {
    if (error instanceof CursorError)
      throw new ApiError(
        400,
        "validation_error",
        "Check the highlighted fields.",
        { cursor: "Enter a valid cursor." },
      );
    if (error instanceof RuleError)
      throw new ApiError(
        error.status,
        error.status === 404
          ? "not_found"
          : error.status === 409
            ? "conflict"
            : "validation_error",
        error.message,
        error.field ? { [error.field]: error.message } : undefined,
      );
    throw error;
  }
}

import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import {
  activeAgents,
  getActivity,
  listActivity,
} from "@budget-buddy/db/activity";
import { CursorError } from "@budget-buddy/db/cursor";
import type { AppDeps } from "../app.ts";
import { ApiError } from "../errors.ts";
import { ErrorSchema, PageQuery } from "./common.ts";

const Who = z.object({ id: z.string(), name: z.string() });
const Line = z
  .object({
    transactionId: z.string().nullable(),
    subject: z.string(),
    what: z.string(),
    before: z.string().nullable(),
    after: z.string().nullable(),
  })
  .openapi("ActivityLine");
const Activity = z
  .object({
    id: z.string().openapi({ description: "The batch, for Undo." }),
    at: z.string(),
    actor: z.enum(["user", "agent"]),
    agent: Who.nullable(),
    title: z.string(),
    count: z.number().int(),
    lines: z.array(Line),
    undo: z.boolean().openapi({ description: "It took back another change." }),
    undone: z.boolean().openapi({ description: "It was taken back since." }),
  })
  .openapi("Activity");

const json = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/activity",
  request: {
    query: PageQuery.extend({
      by: z.string().max(100).optional().openapi({
        description: 'An agent\'s id, or "user". Everyone when left out.',
      }),
    }).strict(),
  },
  responses: {
    200: json(
      "What people and agents changed, newest first, with a few lines of each",
      z.object({
        items: z.array(Activity),
        nextCursor: z.string().nullable(),
        agents: z.array(Who).openapi({
          description: "Agents that have changed something, removed ones too.",
        }),
      }),
    ),
    400: json("Invalid", ErrorSchema),
  },
});

const oneRoute = createRoute({
  method: "get",
  path: "/api/v1/activity/{id}",
  request: {
    params: z.object({ id: z.string() }),
    query: z.object({}).strict(),
  },
  responses: {
    200: json("One change, with up to 500 lines", Activity),
    404: json("Missing", ErrorSchema),
  },
});

export function registerActivity(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  deps: AppDeps,
) {
  app.openapi(listRoute, (c) => {
    const { limit = 20, ...page } = c.req.valid("query");
    try {
      return c.json(
        {
          ...listActivity(deps.db, { ...page, limit }),
          agents: activeAgents(deps.db),
        },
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
  app.openapi(oneRoute, (c) => {
    const found = getActivity(deps.db, c.req.valid("param").id);
    if (!found)
      throw new ApiError(404, "not_found", "That change does not exist.");
    return c.json(found, 200);
  });
}

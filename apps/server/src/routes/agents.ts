import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import {
  AgentError,
  SCOPES,
  createAgent,
  listAgents,
  revokeAgent,
} from "@budget-buddy/db/agents";
import type { AppDeps } from "../app.ts";
import { ApiError } from "../errors.ts";
import { ErrorSchema } from "./common.ts";

const Agent = z
  .object({
    id: z.string(),
    name: z.string(),
    scope: z.enum(SCOPES),
    createdAt: z.string(),
    lastUsedAt: z.string().nullable(),
  })
  .openapi("Agent");

const problem = (description: string) => ({
  description,
  content: { "application/json": { schema: ErrorSchema } },
});
const none = z.object({}).strict();

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/agents",
  request: { query: none },
  responses: {
    200: {
      description: "The agents that can connect, oldest first",
      content: {
        "application/json": { schema: z.object({ items: z.array(Agent) }) },
      },
    },
  },
});

const createRouteDef = createRoute({
  method: "post",
  path: "/api/v1/agents",
  request: {
    query: none,
    body: {
      content: {
        "application/json": {
          schema: z
            .object({ name: z.string(), scope: z.enum(SCOPES) })
            .strict(),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Added. This is the only time the token is given.",
      content: {
        "application/json": {
          schema: z.object({ agent: Agent, token: z.string() }),
        },
      },
    },
    400: problem("Invalid"),
  },
});

const removeRoute = createRoute({
  method: "delete",
  path: "/api/v1/agents/{id}",
  request: { params: z.object({ id: z.string() }), query: none },
  responses: {
    200: {
      description: "Its token no longer works",
      content: {
        "application/json": { schema: z.object({ id: z.string() }) },
      },
    },
    404: problem("Missing"),
  },
});

function asApi(error: unknown): never {
  if (error instanceof AgentError)
    throw new ApiError(
      error.status,
      error.status === 404 ? "not_found" : "validation_error",
      error.message,
      error.field ? { [error.field]: error.message } : undefined,
    );
  throw error;
}

export function registerAgents(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  deps: AppDeps,
) {
  app.openapi(listRoute, (c) => c.json({ items: listAgents(deps.db) }, 200));
  app.openapi(createRouteDef, (c) => {
    try {
      return c.json(createAgent(deps.db, c.req.valid("json")), 200);
    } catch (error) {
      return asApi(error);
    }
  });
  app.openapi(removeRoute, (c) => {
    const { id } = c.req.valid("param");
    try {
      revokeAgent(deps.db, id);
      return c.json({ id }, 200);
    } catch (error) {
      return asApi(error);
    }
  });
}

import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import { CursorError } from "@budget-buddy/db/cursor";
import {
  TagError,
  createTag,
  listTags,
  renameTag,
} from "@budget-buddy/db/tags";
import type { AppDeps } from "../app.ts";
import { ApiError } from "../errors.ts";
import { ErrorSchema, PageQuery } from "./common.ts";

const TagSchema = z.object({ id: z.string(), name: z.string() }).openapi("Tag");

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/tags",
  request: { query: PageQuery.strict() },
  responses: {
    200: {
      description: "Tags",
      content: {
        "application/json": {
          schema: z.object({
            items: z.array(TagSchema),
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

const createRouteDef = createRoute({
  method: "post",
  path: "/api/v1/tags",
  request: {
    query: z.object({}).strict(),
    body: {
      content: {
        "application/json": {
          schema: z.object({ name: z.string() }).strict(),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Created",
      content: {
        "application/json": {
          schema: TagSchema.extend({ batch: z.string() }),
        },
      },
    },
    400: {
      description: "Invalid",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

const renameRoute = createRoute({
  method: "patch",
  path: "/api/v1/tags/{id}",
  request: {
    params: z.object({ id: z.string() }),
    query: z.object({}).strict(),
    body: {
      content: {
        "application/json": {
          schema: z.object({ name: z.string() }).strict(),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Renamed",
      content: {
        "application/json": {
          schema: TagSchema.extend({ batch: z.string() }),
        },
      },
    },
    400: {
      description: "Invalid",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

export function registerTags(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  deps: AppDeps,
) {
  app.openapi(listRoute, (c) => {
    const query = c.req.valid("query");
    try {
      return c.json(
        listTags(deps.db, { cursor: query.cursor, limit: query.limit ?? 50 }),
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
  app.openapi(createRouteDef, (c) => {
    try {
      return c.json(createTag(deps.db, c.req.valid("json").name), 200);
    } catch (error) {
      throw asApi(error);
    }
  });
  app.openapi(renameRoute, (c) => {
    try {
      return c.json(
        renameTag(deps.db, c.req.valid("param").id, c.req.valid("json").name),
        200,
      );
    } catch (error) {
      throw asApi(error);
    }
  });
}

function asApi(error: unknown): never {
  if (error instanceof TagError)
    throw new ApiError(
      error.field === "id" ? 404 : 400,
      error.field === "id" ? "not_found" : "validation_error",
      error.message,
      { [error.field]: error.message },
    );
  throw error;
}

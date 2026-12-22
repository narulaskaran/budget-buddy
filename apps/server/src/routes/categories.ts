import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import { listCategoryGroups } from "@budget-buddy/db/categories";
import { CursorError } from "@budget-buddy/db/cursor";
import type { AppDeps } from "../app.ts";
import { ApiError } from "../errors.ts";
import { ErrorSchema, PageQuery } from "./common.ts";

const CategorySchema = z
  .object({
    id: z.string(),
    groupId: z.string(),
    name: z.string(),
    emoji: z.string().nullable(),
    colour: z.string().nullable(),
    position: z.number().int(),
    excluded: z.boolean(),
    rolloverStartMonth: z.string().nullable(),
  })
  .openapi("Category");

const CategoryGroupSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    emoji: z.string().nullable(),
    colour: z.string().nullable(),
    position: z.number().int(),
    excluded: z.boolean(),
    categories: z.array(CategorySchema),
  })
  .openapi("CategoryGroup");

const groupsRoute = createRoute({
  method: "get",
  path: "/api/v1/category-groups",
  request: { query: PageQuery },
  responses: {
    200: {
      description: "Category groups with categories",
      content: {
        "application/json": {
          schema: z.object({
            items: z.array(CategoryGroupSchema),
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

export function registerCategories(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  deps: AppDeps,
) {
  app.openapi(groupsRoute, (c) => {
    const query = c.req.valid("query");
    try {
      return c.json(
        listCategoryGroups(deps.db, {
          cursor: query.cursor,
          limit: query.limit ?? 50,
        }),
        200,
      );
    } catch (error) {
      if (error instanceof CursorError)
        throw new ApiError(
          400,
          "validation_error",
          "Check the highlighted fields.",
          {
            cursor: "Enter a valid cursor.",
          },
        );
      throw error;
    }
  });
}

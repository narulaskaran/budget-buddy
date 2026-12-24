import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import {
  getCategory,
  getCategoryGroup,
  listCategoryGroups,
} from "@budget-buddy/db/categories";
import {
  categoryUsage,
  createCategory,
  createGroup,
  deleteCategory,
  deleteGroup,
  mergeCategories,
  mergeGroups,
  reorderCategories,
  reorderGroups,
  updateCategory,
  updateGroup,
} from "@budget-buddy/db/catalog";
import type { AppDeps } from "../app.ts";
import { ErrorSchema, PageQuery } from "./common.ts";
import { fromCatalog } from "./catalog.ts";

const Type = z.enum(["regular", "income", "transfer"]).openapi({
  description: "What its transactions are: spending, income or transfers.",
});

const CategorySchema = z
  .object({
    id: z.string(),
    groupId: z.string(),
    name: z.string(),
    emoji: z.string().nullable(),
    colour: z.string().nullable(),
    position: z.number().int(),
    excluded: z.boolean(),
    type: Type,
    rolloverStartMonth: z.string().nullable(),
    /** Set on writes, for Undo. */
    batch: z.string().nullable().optional(),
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
    type: Type,
    categories: z.array(CategorySchema),
    batch: z.string().nullable().optional(),
  })
  .openapi("CategoryGroup");

const Deleted = z.object({
  id: z.string(),
  deleted: z.boolean(),
  batch: z.string().nullable().optional(),
});

const IdParam = z.object({ id: z.string().min(1) });

const Write = z.object({
  name: z.string().optional(),
  emoji: z.string().nullable().optional(),
  colour: z.string().nullable().optional(),
  position: z.number().int().optional(),
  excluded: z.boolean().optional(),
});
const GroupWrite = Write.extend({ type: Type.optional() });
const CategoryWrite = Write.extend({ groupId: z.string().optional() });

const MergeBody = z.object({ intoId: z.string().min(1) });
const DeleteQuery = z.object({ moveToId: z.string().min(1).optional() });

const error = {
  description: "Invalid request",
  content: { "application/json": { schema: ErrorSchema } },
};
const missing = {
  description: "Not found",
  content: { "application/json": { schema: ErrorSchema } },
};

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
    400: error,
  },
});

const createGroupRoute = createRoute({
  method: "post",
  path: "/api/v1/category-groups",
  request: {
    body: {
      content: {
        "application/json": { schema: GroupWrite.extend({ name: z.string() }) },
      },
    },
  },
  responses: {
    200: {
      description: "Created group",
      content: { "application/json": { schema: CategoryGroupSchema } },
    },
    400: error,
  },
});

const patchGroupRoute = createRoute({
  method: "patch",
  path: "/api/v1/category-groups/{id}",
  request: {
    params: IdParam,
    body: { content: { "application/json": { schema: GroupWrite } } },
  },
  responses: {
    200: {
      description: "Updated group",
      content: { "application/json": { schema: CategoryGroupSchema } },
    },
    400: error,
    404: missing,
  },
});

const mergeGroupRoute = createRoute({
  method: "post",
  path: "/api/v1/category-groups/{id}/merge",
  request: {
    params: IdParam,
    body: { content: { "application/json": { schema: MergeBody } } },
  },
  responses: {
    200: {
      description: "Merged group",
      content: { "application/json": { schema: CategoryGroupSchema } },
    },
    400: error,
    404: missing,
  },
});

const deleteGroupRoute = createRoute({
  method: "delete",
  path: "/api/v1/category-groups/{id}",
  request: { params: IdParam },
  responses: {
    200: {
      description: "Deleted group",
      content: {
        "application/json": {
          schema: Deleted,
        },
      },
    },
    400: error,
    404: missing,
  },
});

const createCategoryRoute = createRoute({
  method: "post",
  path: "/api/v1/categories",
  request: {
    body: {
      content: {
        "application/json": {
          schema: CategoryWrite.extend({
            name: z.string(),
            groupId: z.string(),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Created category",
      content: { "application/json": { schema: CategorySchema } },
    },
    400: error,
    404: missing,
  },
});

const patchCategoryRoute = createRoute({
  method: "patch",
  path: "/api/v1/categories/{id}",
  request: {
    params: IdParam,
    body: { content: { "application/json": { schema: CategoryWrite } } },
  },
  responses: {
    200: {
      description: "Updated category",
      content: { "application/json": { schema: CategorySchema } },
    },
    400: error,
    404: missing,
  },
});

const mergeCategoryRoute = createRoute({
  method: "post",
  path: "/api/v1/categories/{id}/merge",
  request: {
    params: IdParam,
    body: { content: { "application/json": { schema: MergeBody } } },
  },
  responses: {
    200: {
      description: "Merged category",
      content: { "application/json": { schema: CategorySchema } },
    },
    400: error,
    404: missing,
  },
});

const deleteCategoryRoute = createRoute({
  method: "delete",
  path: "/api/v1/categories/{id}",
  request: { params: IdParam, query: DeleteQuery },
  responses: {
    200: {
      description: "Deleted category",
      content: {
        "application/json": {
          schema: z.union([CategorySchema, Deleted]),
        },
      },
    },
    400: error,
    404: missing,
  },
});

const getCategoryRoute = createRoute({
  method: "get",
  path: "/api/v1/categories/{id}",
  request: { params: IdParam },
  responses: {
    200: {
      description: "Category",
      content: { "application/json": { schema: CategorySchema } },
    },
    404: missing,
  },
});

const getGroupRoute = createRoute({
  method: "get",
  path: "/api/v1/category-groups/{id}",
  request: { params: IdParam },
  responses: {
    200: {
      description: "Category group",
      content: { "application/json": { schema: CategoryGroupSchema } },
    },
    404: missing,
  },
});

const Ids = z.array(z.string().min(1));
const Reordered = {
  200: {
    description: "New order",
    content: {
      "application/json": {
        schema: z.object({ batch: z.string().nullable() }),
      },
    },
  },
  400: error,
  404: missing,
};

const reorderGroupsRoute = createRoute({
  method: "put",
  path: "/api/v1/category-groups/order",
  request: {
    body: {
      content: { "application/json": { schema: z.object({ ids: Ids }) } },
    },
  },
  responses: Reordered,
});

const reorderCategoriesRoute = createRoute({
  method: "put",
  path: "/api/v1/category-groups/{id}/order",
  request: {
    params: IdParam,
    body: {
      content: { "application/json": { schema: z.object({ ids: Ids }) } },
    },
  },
  responses: Reordered,
});

const usageRoute = createRoute({
  method: "get",
  path: "/api/v1/categories/{id}/usage",
  request: {
    params: IdParam,
    query: z.object({
      intoId: z.string().min(1).optional(),
      month: z
        .string()
        .regex(/^(19|20)\d{2}-(0[1-9]|1[0-2])$/)
        .optional(),
    }),
  },
  responses: {
    200: {
      description: "What merging or deleting would move",
      content: {
        "application/json": {
          schema: z.object({
            month: z.string(),
            spentCents: z.number().int(),
            budgetCents: z.number().int().nullable(),
            intoExcluded: z.boolean(),
            inUse: z.boolean(),
            transactions: z.number().int(),
            recurrings: z.number().int(),
            rules: z.number().int(),
            restartsRollover: z.boolean(),
          }),
        },
      },
    },
    400: error,
    404: missing,
  },
});

export function registerCategories(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  deps: AppDeps,
) {
  app.openapi(groupsRoute, (c) => {
    const query = c.req.valid("query");
    return c.json(
      fromCatalog(() =>
        listCategoryGroups(deps.db, {
          cursor: query.cursor,
          limit: query.limit ?? 50,
        }),
      ),
      200,
    );
  });
  app.openapi(reorderGroupsRoute, (c) =>
    c.json(
      fromCatalog(() => reorderGroups(deps.db, c.req.valid("json").ids)),
      200,
    ),
  );
  app.openapi(reorderCategoriesRoute, (c) =>
    c.json(
      fromCatalog(() =>
        reorderCategories(
          deps.db,
          c.req.valid("param").id,
          c.req.valid("json").ids,
        ),
      ),
      200,
    ),
  );
  app.openapi(usageRoute, (c) =>
    c.json(
      fromCatalog(() =>
        categoryUsage(
          deps.db,
          c.req.valid("param").id,
          c.req.valid("query"),
          deps.today(),
        ),
      ),
      200,
    ),
  );
  app.openapi(getGroupRoute, (c) => {
    const { id } = c.req.valid("param");
    const group = getCategoryGroup(deps.db, id);
    if (!group)
      return c.json(
        {
          error: {
            code: "not_found",
            message: "That group does not exist.",
          },
        },
        404,
      );
    return c.json(group, 200);
  });
  app.openapi(createGroupRoute, (c) =>
    c.json(
      fromCatalog(() => createGroup(deps.db, c.req.valid("json"))),
      200,
    ),
  );
  app.openapi(patchGroupRoute, (c) =>
    c.json(
      fromCatalog(() =>
        updateGroup(deps.db, c.req.valid("param").id, c.req.valid("json")),
      ),
      200,
    ),
  );
  app.openapi(mergeGroupRoute, (c) =>
    c.json(
      fromCatalog(() =>
        mergeGroups(
          deps.db,
          c.req.valid("param").id,
          c.req.valid("json").intoId,
        ),
      ),
      200,
    ),
  );
  app.openapi(deleteGroupRoute, (c) =>
    c.json(
      fromCatalog(() => deleteGroup(deps.db, c.req.valid("param").id)),
      200,
    ),
  );
  app.openapi(getCategoryRoute, (c) => {
    const category = getCategory(deps.db, c.req.valid("param").id);
    if (!category)
      return c.json(
        {
          error: {
            code: "not_found",
            message: "That category does not exist.",
          },
        },
        404,
      );
    return c.json(category, 200);
  });
  app.openapi(createCategoryRoute, (c) =>
    c.json(
      fromCatalog(() => createCategory(deps.db, c.req.valid("json"))),
      200,
    ),
  );
  app.openapi(patchCategoryRoute, (c) =>
    c.json(
      fromCatalog(() =>
        updateCategory(deps.db, c.req.valid("param").id, c.req.valid("json")),
      ),
      200,
    ),
  );
  app.openapi(mergeCategoryRoute, (c) =>
    c.json(
      fromCatalog(() =>
        mergeCategories(
          deps.db,
          c.req.valid("param").id,
          c.req.valid("json").intoId,
          undefined,
          deps.today(),
        ),
      ),
      200,
    ),
  );
  app.openapi(deleteCategoryRoute, (c) =>
    c.json(
      fromCatalog(() =>
        deleteCategory(
          deps.db,
          c.req.valid("param").id,
          c.req.valid("query").moveToId,
          undefined,
          deps.today(),
        ),
      ),
      200,
    ),
  );
}

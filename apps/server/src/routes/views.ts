import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import { CursorError } from "@budget-buddy/db/cursor";
import { FilterError } from "@budget-buddy/db/filters";
import {
  ViewError,
  createView,
  deleteView,
  getView,
  listViews,
  updateView,
} from "@budget-buddy/db/views";
import { SHOWS } from "@budget-buddy/domain";
import type { AppDeps } from "../app.ts";
import { ApiError } from "../errors.ts";
import { Query } from "./analytics.ts";
import { ErrorSchema, PageQuery } from "./common.ts";

const show = z.enum(SHOWS);
export const ViewSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    show,
    query: Query,
    missing: z
      .array(
        z.object({
          kind: z.enum(["category", "group", "account", "tag"]),
          id: z.string(),
          name: z.string().nullable(),
        }),
      )
      .openapi({ description: "What the filters name that is gone." }),
  })
  .openapi("SavedView", {
    description:
      "Relative dates are kept as asked, so the view moves on with the calendar.",
  });

const Body = z.object({ name: z.string(), show, query: Query }).strict();
const Changed = z.object({ view: ViewSchema, batch: z.string() });

export const json = <T extends z.ZodType>(schema: T, description: string) => ({
  description,
  content: { "application/json": { schema } },
});
export const errors = {
  400: json(ErrorSchema, "Invalid"),
  404: json(ErrorSchema, "Not found"),
};
const params = z.object({ id: z.string() });
const none = z.object({}).strict();

const list = createRoute({
  method: "get",
  path: "/api/v1/views",
  request: { query: PageQuery.strict() },
  responses: {
    200: json(
      z.object({
        items: z.array(ViewSchema),
        nextCursor: z.string().nullable(),
      }),
      "Saved views by name",
    ),
    400: errors[400],
  },
});
const one = createRoute({
  method: "get",
  path: "/api/v1/views/{id}",
  request: { params, query: none },
  responses: { 200: json(ViewSchema, "One view"), ...errors },
});
const create = createRoute({
  method: "post",
  path: "/api/v1/views",
  request: {
    query: none,
    body: { required: true, content: { "application/json": { schema: Body } } },
  },
  responses: { 200: json(Changed, "Saved"), 400: errors[400] },
});
const update = createRoute({
  method: "patch",
  path: "/api/v1/views/{id}",
  request: {
    params,
    query: none,
    body: {
      required: true,
      content: { "application/json": { schema: Body.partial() } },
    },
  },
  responses: { 200: json(Changed, "Changed"), ...errors },
});
const remove = createRoute({
  method: "delete",
  path: "/api/v1/views/{id}",
  request: { params, query: none },
  responses: {
    200: json(z.object({ batch: z.string() }), "Deleted"),
    ...errors,
  },
});

/** Runs it, with what was wrong said in the API's own form. */
export function answering<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof ViewError && error.field === "id")
      throw new ApiError(404, "not_found", error.message);
    if (error instanceof ViewError || error instanceof FilterError)
      throw new ApiError(
        400,
        "validation_error",
        "Check the highlighted fields.",
        { [error.field]: error.message },
      );
    if (error instanceof CursorError)
      throw new ApiError(
        400,
        "validation_error",
        "Check the highlighted fields.",
        { cursor: "Enter a valid cursor." },
      );
    throw error;
  }
}

export function registerViews(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  { db, today }: AppDeps,
) {
  app.openapi(list, (c) => {
    const { cursor, limit = 50 } = c.req.valid("query");
    return c.json(
      answering(() => listViews(db, { cursor, limit })),
      200,
    );
  });
  app.openapi(one, (c) =>
    c.json(
      answering(() => getView(db, c.req.valid("param").id)),
      200,
    ),
  );
  app.openapi(create, (c) =>
    c.json(
      answering(() => createView(db, c.req.valid("json"), today())),
      200,
    ),
  );
  app.openapi(update, (c) =>
    c.json(
      answering(() =>
        updateView(db, c.req.valid("param").id, c.req.valid("json"), today()),
      ),
      200,
    ),
  );
  app.openapi(remove, (c) =>
    c.json(
      answering(() => deleteView(db, c.req.valid("param").id)),
      200,
    ),
  );
}

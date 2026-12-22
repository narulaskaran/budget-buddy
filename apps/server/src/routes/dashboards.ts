import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import {
  SIZES,
  createDashboard,
  createStarter,
  deleteDashboard,
  listDashboards,
  updateDashboard,
} from "@budget-buddy/db/dashboards";
import type { AppDeps } from "../app.ts";
import { PageQuery } from "./common.ts";
import { answering, errors, json } from "./views.ts";

const widget = { viewId: z.string(), size: z.enum(SIZES) };
const Dashboard = z
  .object({
    id: z.string(),
    name: z.string(),
    widgets: z.array(z.object({ id: z.string(), ...widget })),
  })
  .openapi("Dashboard", { description: "Saved views, in the order shown." });
const Widgets = z
  .array(z.object({ id: z.string().optional(), ...widget }).strict())
  .openapi({
    description:
      "The whole arrangement in order. One without an id is added; one left out is taken off.",
  });
const Changed = z.object({ dashboard: Dashboard, batch: z.string() });
const params = z.object({ id: z.string() });
const none = z.object({}).strict();
const body = <T extends z.ZodType>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

const list = createRoute({
  method: "get",
  path: "/api/v1/dashboards",
  request: { query: PageQuery.strict() },
  responses: {
    200: json(
      z.object({
        items: z.array(Dashboard),
        nextCursor: z.string().nullable(),
      }),
      "Dashboards, oldest first",
    ),
    400: errors[400],
  },
});
const create = createRoute({
  method: "post",
  path: "/api/v1/dashboards",
  request: {
    query: none,
    body: body(
      z.union([
        z.object({ name: z.string(), widgets: Widgets.optional() }).strict(),
        z
          .object({ starter: z.literal(true) })
          .strict()
          .openapi({
            description:
              "A dashboard to start from, with new views of its own.",
          }),
      ]),
    ),
  },
  responses: { 200: json(Changed, "Created"), 400: errors[400] },
});
const update = createRoute({
  method: "patch",
  path: "/api/v1/dashboards/{id}",
  request: {
    params,
    query: none,
    body: body(
      z
        .object({ name: z.string().optional(), widgets: Widgets.optional() })
        .strict(),
    ),
  },
  responses: { 200: json(Changed, "Changed"), ...errors },
});
const remove = createRoute({
  method: "delete",
  path: "/api/v1/dashboards/{id}",
  request: { params, query: none },
  responses: {
    200: json(z.object({ batch: z.string() }), "Deleted. Its views stay."),
    ...errors,
  },
});

export function registerDashboards(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  { db, today }: AppDeps,
) {
  app.openapi(list, (c) => {
    const { cursor, limit = 50 } = c.req.valid("query");
    return c.json(
      answering(() => listDashboards(db, { cursor, limit })),
      200,
    );
  });
  app.openapi(create, (c) => {
    const input = c.req.valid("json");
    return c.json(
      answering(() =>
        "starter" in input
          ? createStarter(db, today())
          : createDashboard(db, input),
      ),
      200,
    );
  });
  app.openapi(update, (c) =>
    c.json(
      answering(() =>
        updateDashboard(db, c.req.valid("param").id, c.req.valid("json")),
      ),
      200,
    ),
  );
  app.openapi(remove, (c) =>
    c.json(
      answering(() => deleteDashboard(db, c.req.valid("param").id)),
      200,
    ),
  );
}

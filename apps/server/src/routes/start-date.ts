import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import { readStartDate, setStartDate } from "@budget-buddy/db/budgets";
import type { AppDeps } from "../app.ts";
import { fromCatalog } from "./catalog.ts";
import { ErrorSchema } from "./common.ts";

const StartDate = z
  .object({
    date: z.string().nullable(),
    firstDate: z.string().nullable(),
    hidden: z.number().int(),
  })
  .openapi("StartDate", {
    description:
      "Transactions before `date` are hidden and counted nowhere, but kept.",
  });

const readRoute = createRoute({
  method: "get",
  path: "/api/v1/start-date",
  responses: {
    200: {
      description: "Where the data shown starts",
      content: { "application/json": { schema: StartDate } },
    },
  },
});
const setRoute = createRoute({
  method: "patch",
  path: "/api/v1/start-date",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({ date: z.string().nullable() }).strict(),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Changed",
      content: {
        "application/json": {
          schema: z.object({
            date: z.string().nullable(),
            firstDate: z.string().nullable(),
            hidden: z.number().int(),
            batch: z.string().nullable(),
          }),
        },
      },
    },
    400: {
      description: "Not a date, or in the future",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

export function registerStartDate(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  deps: AppDeps,
) {
  app.openapi(readRoute, (c) => c.json(readStartDate(deps.db), 200));
  app.openapi(setRoute, (c) =>
    c.json(
      fromCatalog(() =>
        setStartDate(deps.db, c.req.valid("json").date, deps.today()),
      ),
      200,
    ),
  );
}

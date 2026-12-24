import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import type { AppDeps } from "../app.ts";
import { ApiError } from "../errors.ts";
import { ErrorSchema } from "./common.ts";

const Learning = z
  .object({
    /** False with demo data. */
    available: z.boolean(),
    on: z.boolean(),
    learnedAt: z.string().nullable(),
    typeLabels: z.number().int(),
    categoryLabels: z.number().int(),
    unconfirmed: z.number().int(),
  })
  .openapi("Learning");
const OFF = {
  available: false,
  on: false,
  learnedAt: null,
  typeLabels: 0,
  categoryLabels: 0,
  unconfirmed: 0,
};
const ok = {
  200: {
    description: "Learning from your own categories",
    content: { "application/json": { schema: Learning } },
  },
};
const refused = {
  description: "Not possible",
  content: { "application/json": { schema: ErrorSchema } },
};

const readRoute = createRoute({
  method: "get",
  path: "/api/v1/learning",
  responses: ok,
});
const setRoute = createRoute({
  method: "patch",
  path: "/api/v1/learning",
  request: {
    body: {
      required: true,
      content: {
        "application/json": { schema: z.object({ on: z.boolean() }).strict() },
      },
    },
  },
  responses: { ...ok, 400: refused, 503: refused },
});

export function registerLearning(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  { learning }: AppDeps,
) {
  app.openapi(readRoute, (c) =>
    c.json(learning ? { available: true, ...learning.read() } : OFF, 200),
  );
  app.openapi(setRoute, (c) => {
    if (!learning)
      throw new ApiError(503, "unavailable", "Demo data does not learn.");
    return c.json(
      { available: true, ...learning.set(c.req.valid("json").on) },
      200,
    );
  });
}

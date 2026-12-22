import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";

const healthRoute = createRoute({
  method: "get",
  path: "/healthz",
  responses: {
    200: {
      description: "Service is up",
      content: {
        "application/json": { schema: z.object({ ok: z.literal(true) }) },
      },
    },
  },
});

export function registerHealth(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  _deps?: unknown,
) {
  app.openapi(healthRoute, (c) => c.json({ ok: true as const }, 200));
}

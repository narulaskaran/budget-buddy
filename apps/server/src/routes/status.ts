import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import type { AppDeps } from "../app.ts";

const statusRoute = createRoute({
  method: "get",
  path: "/api/v1/status",
  responses: {
    200: {
      description: "App status without secrets",
      content: {
        "application/json": {
          schema: z
            .object({
              version: z.string(),
              dataMode: z.string(),
              plaidKeysSet: z.boolean(),
              secretKeySet: z.boolean(),
              today: z.string(),
            })
            .openapi("Status"),
        },
      },
    },
  },
});

export function registerStatus(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  deps: AppDeps,
) {
  app.openapi(statusRoute, (c) =>
    c.json(
      {
        version: deps.version,
        dataMode: deps.dataMode,
        plaidKeysSet: deps.plaidKeysSet,
        secretKeySet: deps.secretKeySet,
        today: deps.today(),
      },
      200,
    ),
  );
}

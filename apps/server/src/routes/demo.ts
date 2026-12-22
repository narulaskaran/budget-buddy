import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import type { AppDeps } from "../app.ts";
import { ApiError } from "../errors.ts";
import { ErrorSchema } from "./common.ts";

const responses = {
  200: {
    description: "Which data is in use now",
    content: {
      "application/json": { schema: z.object({ demo: z.boolean() }) },
    },
  },
  409: {
    description: "The data in use cannot be changed",
    content: { "application/json": { schema: ErrorSchema } },
  },
  503: {
    description: "Demo data is not available",
    content: { "application/json": { schema: ErrorSchema } },
  },
};

export function registerDemo(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  deps: AppDeps,
) {
  for (const [method, demo] of [
    ["post", true],
    ["delete", false],
  ] as const)
    app.openapi(
      createRoute({ method, path: "/api/v1/demo", responses }),
      async (c) => {
        if (!deps.setDemo)
          throw new ApiError(503, "unavailable", "Demo data is not available.");
        await deps.setDemo(demo);
        return c.json({ demo }, 200);
      },
    );
}

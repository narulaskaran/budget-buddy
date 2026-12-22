import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import type { AppDeps } from "../app.ts";
import { ApiError } from "../errors.ts";
import { ErrorSchema } from "./common.ts";

const SyncReport = z
  .object({
    connectionId: z.string(),
    ok: z.boolean(),
    cursor: z.string().optional(),
    error: z.string().optional(),
  })
  .openapi("SyncReport");

const syncRoute = createRoute({
  method: "post",
  path: "/api/v1/sync",
  request: {
    body: {
      required: false,
      content: {
        "application/json": {
          schema: z
            .object({ connectionId: z.string().optional() })
            .openapi("SyncRequest"),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Sync finished or joined a run already going",
      content: {
        "application/json": {
          schema: z.object({ items: z.array(SyncReport) }),
        },
      },
    },
    400: {
      description: "Invalid body",
      content: { "application/json": { schema: ErrorSchema } },
    },
    503: {
      description: "Sync is not available",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

export function registerSync(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  deps: AppDeps,
) {
  app.openapi(syncRoute, async (c) => {
    if (!deps.sync)
      throw new ApiError(503, "unavailable", "Sync is not available.");
    const body = c.req.valid("json") ?? {};
    const items = await deps.sync.sync(body.connectionId);
    return c.json({ items }, 200);
  });
}

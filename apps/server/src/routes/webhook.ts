import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import type { AppDeps } from "../app.ts";
import { ApiError } from "../errors.ts";
import { ErrorSchema } from "./common.ts";

const Webhook = z
  .object({
    /** False with demo data, which tells nobody anything. */
    available: z.boolean(),
    webhook: z
      .object({
        address: z.string().openapi({
          description: "Where messages go, without the part after a ?.",
        }),
        connectedAt: z.string(),
        waiting: z.number().int().openapi({
          description:
            "Messages that have not got through and are tried again.",
        }),
        lastSentAt: z.string().nullable(),
        error: z.string().nullable(),
      })
      .nullable(),
  })
  .openapi("Webhook");

const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});
const answers = <T extends z.ZodType>(schema: T) => ({
  200: { description: "Done", content: json(schema) },
  400: {
    description: "That address can't be used",
    content: json(ErrorSchema),
  },
  409: { description: "There is no webhook", content: json(ErrorSchema) },
  503: { description: "Not available", content: json(ErrorSchema) },
});

const path = "/api/v1/webhook";
const statusRoute = createRoute({
  method: "get",
  path,
  responses: answers(Webhook),
});
const connectRoute = createRoute({
  method: "put",
  path,
  request: {
    body: {
      required: true,
      content: json(z.object({ url: z.string().min(1).max(2000) }).strict()),
    },
  },
  responses: answers(
    z.object({
      secret: z.string().openapi({
        description: "Signs every message. It is shown only this once.",
      }),
    }),
  ),
});
const removeRoute = createRoute({
  method: "delete",
  path,
  responses: answers(Webhook),
});
const testRoute = createRoute({
  method: "post",
  path: `${path}/test`,
  responses: answers(
    z.object({ ok: z.boolean(), error: z.string().nullable() }),
  ),
});

export function registerWebhook(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  deps: AppDeps,
) {
  const service = () => {
    if (!deps.webhooks)
      throw new ApiError(
        503,
        "unavailable",
        "Webhooks are not available here.",
      );
    return deps.webhooks;
  };
  const view = () => {
    const found = deps.webhooks?.status();
    return {
      available: !!deps.webhooks,
      webhook: found
        ? {
            address: found.shown,
            connectedAt: found.connectedAt,
            waiting: found.waiting,
            lastSentAt: found.lastSentAt,
            error: found.error,
          }
        : null,
    };
  };
  app.openapi(statusRoute, (c) => c.json(view(), 200));
  app.openapi(connectRoute, async (c) =>
    c.json(await service().connect(c.req.valid("json").url), 200),
  );
  app.openapi(removeRoute, async (c) => {
    await service().disconnect();
    return c.json(view(), 200);
  });
  app.openapi(testRoute, async (c) => c.json(await service().test(), 200));
}

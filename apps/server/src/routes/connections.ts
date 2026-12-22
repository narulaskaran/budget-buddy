import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import { SLOT_LIMIT } from "@budget-buddy/db/connections";
import type { AppDeps } from "../app.ts";
import { ApiError } from "../errors.ts";
import { bankViews } from "../linking.ts";
import { ErrorSchema } from "./common.ts";

export const Bank = z
  .object({
    id: z.string(),
    name: z.string(),
    accounts: z.array(z.string()),
    last: z.string().nullable(),
    state: z.string(),
    status: z.string(),
    action: z.enum(["Repair", "Sync", "Renew consent"]).nullable(),
    environment: z.string(),
    message: z.string().nullable(),
    consentExpiresAt: z.string().nullable(),
  })
  .openapi("Bank");

const Connections = z
  .object({
    /** Made-up data is in use, so no real bank can be reached. */
    demo: z.boolean(),
    banks: z.array(Bank),
    used: z.number().int(),
    limit: z.number().int(),
    setup: z.enum(["missing", "locked", "ready"]),
    environment: z.enum(["sandbox", "production"]).nullable(),
    session: z.object({ id: z.string(), expiresAt: z.string() }).nullable(),
  })
  .openapi("Connections");

const Session = z.object({
  sessionId: z.string(),
  linkToken: z.string(),
  expiresAt: z.string(),
});

const Completion = z
  .object({
    status: z.enum(["linked", "repaired", "duplicate", "unresolved"]),
    connectionId: z.string().optional(),
    duplicate: z
      .object({ connectionId: z.string(), name: z.string() })
      .optional(),
    message: z.string().optional(),
  })
  .openapi("LinkCompletion");

const text = z.string().max(500);
const LinkResult = z
  .object({
    publicToken: text.min(1).optional(),
    institutionId: text.nullable().optional(),
    institutionName: text.nullable().optional(),
    accounts: z
      .array(z.object({ name: text, mask: text.nullable() }))
      .max(200)
      .optional(),
    confirmDuplicate: z.boolean().optional(),
  })
  .openapi("LinkResult");

const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});
const ok = <T extends z.ZodType>(schema: T) => ({
  200: { description: "Done", content: json(schema) },
});
const failures = Object.fromEntries(
  (
    [
      [400, "Invalid request"],
      [403, "Production linking is locked"],
      [404, "Not found"],
      [409, "Not possible now"],
      [502, "Plaid refused or could not be reached"],
      [503, "Plaid is not set up"],
    ] as const
  ).map(([status, description]) => [
    status,
    { description, content: json(ErrorSchema) },
  ]),
);
const Done = z.object({ ok: z.literal(true), message: z.string() });

const connectionId = z.object({ connectionId: z.string() });
const sessionId = z.object({ sessionId: z.string() });
const body = <T extends z.ZodType>(schema: T) => ({
  body: { required: true, content: json(schema) },
});

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/connections",
  responses: { ...ok(Connections), ...failures },
});
const unlockRoute = createRoute({
  method: "post",
  path: "/api/v1/connections/unlock",
  request: body(z.object({ code: z.string().min(1).max(100) })),
  responses: { ...ok(Done), ...failures },
});
const linkRoute = createRoute({
  method: "post",
  path: "/api/v1/connections/link",
  request: body(z.object({ product: z.enum(["bank", "investment"]) })),
  responses: {
    ...ok(
      Session.extend({
        used: z.number().int(),
        existing: z.array(Bank),
      }).openapi("LinkSession"),
    ),
    ...failures,
  },
});
const completeRoute = createRoute({
  method: "post",
  path: "/api/v1/connections/link/{sessionId}/complete",
  request: { params: sessionId, ...body(LinkResult) },
  responses: { ...ok(Completion), ...failures },
});
const cancelRoute = createRoute({
  method: "delete",
  path: "/api/v1/connections/link/{sessionId}",
  request: { params: sessionId },
  responses: { ...ok(Done), ...failures },
});
const repairRoute = createRoute({
  method: "post",
  path: "/api/v1/connections/{connectionId}/repair",
  request: { params: connectionId },
  responses: { ...ok(Session.openapi("RepairSession")), ...failures },
});
const disconnectRoute = createRoute({
  method: "post",
  path: "/api/v1/connections/{connectionId}/disconnect",
  request: { params: connectionId },
  responses: { ...ok(Done), ...failures },
});
const removeRoute = createRoute({
  method: "post",
  path: "/api/v1/connections/{connectionId}/remove",
  request: {
    params: connectionId,
    ...body(z.object({ name: z.string().max(500) })),
  },
  responses: { ...ok(Done), ...failures },
});

export function registerConnections(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  deps: AppDeps,
) {
  const linking = () => {
    if (!deps.linking)
      throw new ApiError(503, "unavailable", "Connections are not available.");
    return deps.linking;
  };
  const done = (message: string) => ({ ok: true as const, message });

  app.openapi(listRoute, (c) => {
    if (deps.dataMode === "demo")
      return c.json(
        {
          demo: true,
          banks: bankViews(deps.db, Date.now()),
          used: 0,
          limit: SLOT_LIMIT,
          setup: "missing" as const,
          environment: null,
          session: null,
        },
        200,
      );
    return c.json({ demo: false, ...linking().list() }, 200);
  });
  app.openapi(unlockRoute, (c) => {
    linking().unlock(c.req.valid("json").code);
    return c.json(done("Real bank linking is unlocked."), 200);
  });
  app.openapi(linkRoute, async (c) =>
    c.json(await linking().createSession(c.req.valid("json").product), 200),
  );
  app.openapi(completeRoute, async (c) =>
    c.json(
      await linking().complete(
        c.req.valid("param").sessionId,
        c.req.valid("json"),
      ),
      200,
    ),
  );
  app.openapi(cancelRoute, (c) => {
    linking().cancel(c.req.valid("param").sessionId);
    return c.json(done("Link cancelled."), 200);
  });
  app.openapi(repairRoute, async (c) =>
    c.json(
      await linking().createRepair(c.req.valid("param").connectionId),
      200,
    ),
  );
  app.openapi(disconnectRoute, async (c) => {
    await linking().disconnect(c.req.valid("param").connectionId);
    return c.json(done("Disconnected. Your history is kept."), 200);
  });
  app.openapi(removeRoute, async (c) => {
    const { calledPlaid } = await linking().remove(
      c.req.valid("param").connectionId,
      c.req.valid("json").name,
    );
    const ended = calledPlaid
      ? "Removed for good."
      : "Removed from this list. Plaid was not called, because no access to this bank is saved: check your Plaid Dashboard.";
    return c.json(
      done(
        `${ended} Your history is kept. The slot is not returned: it still counts towards your ten.`,
      ),
      200,
    );
  });
}

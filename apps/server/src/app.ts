import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { serveStatic } from "@hono/node-server/serve-static";
import { getConnInfo } from "@hono/node-server/conninfo";
import { bodyLimit } from "hono/body-limit";
import type { HttpBindings } from "@hono/node-server";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Db } from "@budget-buddy/db/database";
import { listAccounts, listCategoryGroups } from "@budget-buddy/db/reads";
import {
  allowedHost,
  isMcpPath,
  isWrite,
  originMatches,
  parseOrigin,
  peerAllowed,
  requestScheme,
  securityHeaders,
} from "./access.ts";
import { ApiError, errorBody, fieldErrors } from "./errors.ts";
import { requestPath, writeLog } from "./log.ts";

export type AppDeps = {
  db: Db;
  today: () => string;
  allowedHosts: readonly string[];
  appOrigin?: string;
  version: string;
  dataMode: string;
  plaidKeysSet: boolean;
  secretKeySet: boolean;
  webRoot?: string;
  log?: (line: string) => void;
  peer?: (c: { env: HttpBindings }) => string | undefined;
  bodyLimitBytes?: number;
  secrets?: readonly string[];
};

const ErrorSchema = z
  .object({
    error: z.object({
      code: z.string(),
      message: z.string(),
      fields: z.record(z.string(), z.string()).optional(),
    }),
  })
  .openapi("Error");

const Money = z.number().int().nullable();

const AccountSchema = z
  .object({
    id: z.string(),
    connectionId: z.string().nullable(),
    kind: z.string(),
    name: z.string().nullable(),
    userName: z.string().nullable(),
    closedDate: z.string().nullable(),
    mask: z.string().nullable(),
    currency: z.string(),
    balanceCents: Money,
    availableBalanceCents: Money,
    creditLimitCents: Money,
    asOf: z.string().nullable(),
  })
  .openapi("Account");

const CategorySchema = z
  .object({
    id: z.string(),
    groupId: z.string(),
    name: z.string(),
    emoji: z.string().nullable(),
    colour: z.string().nullable(),
    position: z.number().int(),
    excluded: z.boolean(),
    rolloverStartMonth: z.string().nullable(),
  })
  .openapi("Category");

const CategoryGroupSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    emoji: z.string().nullable(),
    colour: z.string().nullable(),
    position: z.number().int(),
    excluded: z.boolean(),
    categories: z.array(CategorySchema),
  })
  .openapi("CategoryGroup");

const PageQuery = z.object({
  cursor: z
    .string()
    .regex(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    )
    .optional()
    .openapi({ description: "Last id from the previous page" }),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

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

const accountsRoute = createRoute({
  method: "get",
  path: "/api/v1/accounts",
  request: { query: PageQuery },
  responses: {
    200: {
      description: "Accounts",
      content: {
        "application/json": {
          schema: z.object({
            items: z.array(AccountSchema),
            nextCursor: z.string().nullable(),
          }),
        },
      },
    },
    400: {
      description: "Invalid query",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

const groupsRoute = createRoute({
  method: "get",
  path: "/api/v1/category-groups",
  request: { query: PageQuery },
  responses: {
    200: {
      description: "Category groups with categories",
      content: {
        "application/json": {
          schema: z.object({
            items: z.array(CategoryGroupSchema),
            nextCursor: z.string().nullable(),
          }),
        },
      },
    },
    400: {
      description: "Invalid query",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

export const openApiConfig = {
  openapi: "3.0.0",
  info: { title: "Budget Buddy", version: "1.0.0" },
};

export function createApp(deps: AppDeps) {
  const log = deps.log ?? ((line: string) => console.log(line));
  const webRoot =
    deps.webRoot ?? resolve(import.meta.dirname, "../../web/dist");
  const app = new OpenAPIHono<{ Bindings: HttpBindings }>({
    defaultHook: (result, c) => {
      if (!result.success)
        return c.json(
          errorBody(
            "validation_error",
            "Check the highlighted fields.",
            fieldErrors(result.error.issues),
          ),
          400,
        );
    },
  });

  app.use("*", async (c, next) => {
    const started = Date.now();
    const path = requestPath(c.req.url);
    let status = 500;
    try {
      for (const [key, value] of Object.entries(securityHeaders))
        c.header(key, value);
      const denied = checkAccess(c, deps);
      if (denied) {
        status = denied.status;
        return denied;
      }
      await next();
      status = c.res.status;
    } finally {
      writeLog(log, {
        method: c.req.method,
        path,
        status,
        ms: Date.now() - started,
      });
    }
  });

  app.use(
    "*",
    bodyLimit({
      maxSize: deps.bodyLimitBytes ?? 1_048_576,
      onError: (c) =>
        c.json(
          errorBody("payload_too_large", "That request is too large."),
          413,
        ),
    }),
  );

  app.openapi(healthRoute, (c) => c.json({ ok: true as const }, 200));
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
  app.openapi(accountsRoute, (c) => {
    const query = c.req.valid("query");
    return c.json(
      listAccounts(deps.db, {
        cursor: query.cursor,
        limit: query.limit ?? 50,
      }),
      200,
    );
  });
  app.openapi(groupsRoute, (c) => {
    const query = c.req.valid("query");
    return c.json(
      listCategoryGroups(deps.db, {
        cursor: query.cursor,
        limit: query.limit ?? 50,
      }),
      200,
    );
  });

  app.all("/mcp", (c) =>
    c.json(errorBody("not_found", "MCP is not available yet."), 404),
  );
  app.all("/mcp/*", (c) =>
    c.json(errorBody("not_found", "MCP is not available yet."), 404),
  );

  app.on(["GET", "HEAD"], "/*", serveStatic({ root: webRoot }));
  app.on(["GET", "HEAD"], "/*", async (c, next) => {
    if (!clientRoute(c.req.path, c.req.header("accept"))) return next();
    const file = resolve(webRoot, "index.html");
    if (!existsSync(file)) return next();
    return c.html(readFileSync(file, "utf8"));
  });

  app.notFound((c) =>
    c.json(errorBody("not_found", "That path does not exist."), 404),
  );
  app.onError((error, c) => {
    if (error instanceof ApiError)
      return c.json(error.body, error.status as 400);
    log(
      JSON.stringify({
        error: "internal",
        detail: redactDetail(error, deps.secrets ?? []),
      }),
    );
    return c.json(
      errorBody("internal", "Something went wrong. Try again."),
      500,
    );
  });

  return app;
}

export function openApiDocument(app: OpenAPIHono<{ Bindings: HttpBindings }>) {
  return app.getOpenAPIDocument(openApiConfig);
}

function checkAccess(
  c: {
    req: {
      method: string;
      url: string;
      path: string;
      header: (name: string) => string | undefined;
      raw: Request;
    };
    env: HttpBindings;
    json: (body: unknown, status: 403) => Response;
  },
  deps: AppDeps,
) {
  const incoming = c.env?.incoming;
  const hosts = incoming?.headersDistinct?.host;
  if (hosts && hosts.length !== 1)
    return c.json(errorBody("forbidden", "This request is not allowed."), 403);
  const host = allowedHost(c.req.header("host"), deps.allowedHosts);
  if (!host)
    return c.json(errorBody("forbidden", "This request is not allowed."), 403);
  const peer = deps.peer ? deps.peer({ env: c.env }) : peerFrom(c);
  if (!peerAllowed(peer))
    return c.json(errorBody("forbidden", "This request is not allowed."), 403);

  const originHeader = c.req.header("origin");
  if (isMcpPath(c.req.path)) {
    if (originHeader)
      return c.json(
        errorBody("forbidden", "This request is not allowed."),
        403,
      );
    return;
  }
  if (!isWrite(c.req.method)) return;
  const origin = parseOrigin(originHeader);
  const encrypted = Boolean(
    incoming?.socket &&
    "encrypted" in incoming.socket &&
    incoming.socket.encrypted,
  );
  const scheme = requestScheme(c.req.url, encrypted);
  if (!origin || !originMatches(origin, host, scheme, deps.appOrigin))
    return c.json(errorBody("forbidden", "This request is not allowed."), 403);
}

function peerFrom(c: { env: HttpBindings }) {
  try {
    return getConnInfo(c as never).remote.address;
  } catch {
    return undefined;
  }
}

export function clientRoute(path: string, accept: string | undefined) {
  if (path === "/healthz" || path.startsWith("/api") || isMcpPath(path))
    return false;
  const last = path.split("/").pop() ?? "";
  if (last.includes(".")) return false;
  if (!accept || accept.includes("*/*") || /text\/html/i.test(accept))
    return true;
  return false;
}

function redactDetail(error: unknown, secrets: readonly string[]) {
  let text =
    error instanceof Error ? (error.stack ?? error.message) : "unknown";
  for (const secret of secrets)
    if (secret) text = text.split(secret).join("[redacted]");
  return text;
}

export { serve } from "@hono/node-server";

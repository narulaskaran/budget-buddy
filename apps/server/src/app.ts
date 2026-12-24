import { OpenAPIHono } from "@hono/zod-openapi";
import { serveStatic } from "@hono/node-server/serve-static";
import { getConnInfo } from "@hono/node-server/conninfo";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import type { HttpBindings } from "@hono/node-server";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Db } from "@budget-buddy/db/database";
import type { SyncService } from "./sync.ts";
import type { BackupService } from "./backups.ts";
import type { Linking } from "./linking.ts";
import type { MailService } from "./mail.ts";
import type { WebhookService } from "./webhooks.ts";
import type { LearningService } from "./learning.ts";
import {
  allowedHost,
  connectionsHeaders,
  isMcpPath,
  isWrite,
  normalizePath,
  originMatches,
  parseOrigin,
  peerAllowed,
  rawTargetAllowed,
  requestScheme,
  securityHeaders,
  type OriginValue,
} from "./access.ts";
import { compressed } from "./compress.ts";
import { ApiError, errorBody, fieldErrors, httpError } from "./errors.ts";
import { redactSecrets, requestPath, writeLog } from "./log.ts";
import { admit, handleMcp } from "./mcp/index.ts";
import { registerRoutes } from "./routes.ts";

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
  sync?: SyncService;
  /** Swaps between the real database and the demo one. */
  setDemo?: (demo: boolean) => Promise<void>;
  backups?: BackupService;
  linking?: Linking;
  mail?: MailService;
  webhooks?: WebhookService;
  learning?: LearningService;
};

export type App = OpenAPIHono<{ Bindings: HttpBindings }>;

export const openApiConfig = {
  openapi: "3.0.0",
  info: { title: "Budget Buddy", version: "1.0.0" },
};

export function createApp(deps: AppDeps) {
  const log = deps.log ?? ((line: string) => console.log(line));
  const webRoot =
    deps.webRoot ?? resolve(import.meta.dirname, "../../web/dist");
  const appOrigin = deps.appOrigin ? parseOrigin(deps.appOrigin) : undefined;
  let indexHtml: string | undefined;
  const app: App = new OpenAPIHono<{ Bindings: HttpBindings }>({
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
    const path = normalizePath(requestPath(c.req.url));
    let status = 500;
    let route = "[malformed]";
    try {
      if (path === null) {
        status = 400;
        return finish(
          Response.json(
            errorBody("bad_request", "That path could not be read."),
            { status: 400 },
          ),
          "/api",
        );
      }
      const denied = checkAccess(c, deps, path, appOrigin ?? undefined);
      if (denied) {
        status = denied.status;
        route = matchedRoute(c, path);
        return finish(denied, path);
      }
      if (deps.sync && isWrite(c.req.method) && path !== "/api/v1/sync")
        await deps.sync.waitForWrite();
      await next();
      status = c.res.status;
      route = matchedRoute(c, path);
      const answer = isMcpPath(path)
        ? c.res
        : await compressed(c.res, c.req.header("accept-encoding"));
      // Hono copies the headers of the answer it replaces, so it is let go first.
      c.res = undefined;
      c.res = finish(answer, path);
    } catch (error) {
      const handled = handleError(error, deps, log);
      status = handled.status;
      route = path === null ? "[malformed]" : matchedRoute(c, path);
      return finish(handled, path ?? "/api");
    } finally {
      writeLog(
        log,
        {
          method: c.req.method,
          route: path === null ? "[malformed]" : route,
          status,
          ms: Date.now() - started,
        },
        deps.secrets ?? [],
      );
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

  registerRoutes(app, deps);

  app.all("/mcp", async (c) => {
    // Asked again, since a token may have been removed while a sync finished.
    const agent = admit(deps.db, c.req.header("authorization"));
    return agent instanceof Response
      ? agent
      : handleMcp(deps, agent, c.req.raw, (error) =>
          logError(error, deps, log),
        );
  });

  app.on(
    ["GET", "HEAD"],
    "/*",
    serveStatic({ root: webRoot, precompressed: true }),
  );
  app.on(["GET", "HEAD"], "/*", async (c, next) => {
    const path = normalizePath(c.req.path);
    if (path === null || !clientRoute(path, c.req.header("accept")))
      return next();
    if (indexHtml === undefined) {
      const file = resolve(webRoot, "index.html");
      if (!existsSync(file)) return next();
      indexHtml = readFileSync(file, "utf8");
    }
    return c.html(indexHtml);
  });

  app.notFound((c) =>
    c.json(errorBody("not_found", "That path does not exist."), 404),
  );
  app.onError((error, c) => {
    const handled = handleError(error, deps, log);
    return finish(handled, normalizePath(requestPath(c.req.url)) ?? "/api");
  });

  return app;
}

function matchedRoute(
  c: { req: { matchedRoutes: { path: string }[] } },
  path: string,
) {
  const routes = c.req.matchedRoutes.map((route) => route.path);
  if (routes.includes(path)) return path;
  const specific = routes.filter((route) => route !== "/*" && route !== "*");
  return specific.at(-1) ?? "[unmatched]";
}

export function openApiDocument(app: App) {
  return app.getOpenAPIDocument(openApiConfig);
}

function handleError(
  error: unknown,
  deps: AppDeps,
  log: (line: string) => void,
) {
  if (error instanceof ApiError)
    return Response.json(error.body, { status: error.status });
  if (error instanceof HTTPException)
    return Response.json(httpError(error.status), { status: error.status });
  logError(error, deps, log);
  return Response.json(
    errorBody("internal", "Something went wrong. Try again."),
    { status: 500 },
  );
}

function logError(error: unknown, deps: AppDeps, log: (line: string) => void) {
  log(
    JSON.stringify({
      error: "internal",
      detail: redactSecrets(
        error instanceof Error ? (error.stack ?? error.message) : "unknown",
        deps.secrets ?? [],
      ),
    }),
  );
}

function finish(response: Response, path: string) {
  const headers = new Headers(response.headers);
  const own =
    path === "/connections" &&
    (headers.get("content-type") ?? "").includes("text/html")
      ? connectionsHeaders
      : securityHeaders;
  for (const [key, value] of Object.entries(own)) headers.set(key, value);
  if (path.startsWith("/api") || isMcpPath(path))
    headers.set("Cache-Control", "no-store");
  else if (
    (path.startsWith("/assets/") || path.startsWith("/fonts/")) &&
    response.status === 200
  ) {
    headers.set("Cache-Control", "public, max-age=31536000, immutable");
    headers.set("Vary", "Accept-Encoding");
  } else if ((headers.get("content-type") ?? "").includes("text/html"))
    headers.set("Cache-Control", "no-cache");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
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
  path: string,
  appOrigin: OriginValue | undefined,
) {
  const incoming = c.env?.incoming;
  if (incoming && !rawTargetAllowed(incoming.url))
    return c.json(errorBody("forbidden", "This request is not allowed."), 403);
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
  if (isMcpPath(path)) {
    if (originHeader !== undefined)
      return c.json(
        errorBody("forbidden", "This request is not allowed."),
        403,
      );
    const agent = admit(deps.db, c.req.header("authorization"));
    return agent instanceof Response ? agent : undefined;
  }
  if (!isWrite(c.req.method)) return;
  const origin = parseOrigin(originHeader);
  const encrypted = Boolean(
    incoming?.socket &&
    "encrypted" in incoming.socket &&
    incoming.socket.encrypted,
  );
  const scheme = requestScheme(encrypted);
  if (!origin || !originMatches(origin, host, scheme, appOrigin))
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
  if (path === "/assets" || path.startsWith("/assets/")) return false;
  if (path === "/fonts" || path.startsWith("/fonts/")) return false;
  const last = path.split("/").pop() ?? "";
  if (last.includes(".")) return false;
  return Boolean(accept && /text\/html/i.test(accept));
}

export { serve } from "@hono/node-server";

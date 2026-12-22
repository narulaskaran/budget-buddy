import { OpenAPIHono } from "@hono/zod-openapi";
import { serveStatic } from "@hono/node-server/serve-static";
import { resolve } from "node:path";

export const app = new OpenAPIHono();
app.get("/healthz", (c) => c.json({ ok: true }));
app.use(
  "/*",
  serveStatic({ root: resolve(import.meta.dirname, "../../web/dist") }),
);

export { serve } from "@hono/node-server";

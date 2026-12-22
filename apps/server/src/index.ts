import { serve } from "@hono/node-server";
import { app } from "./app.ts";

if (process.env.BIND_ADDRESS === "0.0.0.0")
  console.warn(
    "Warning: published on all IPv4 interfaces without authentication.",
  );
const server = serve({
  fetch: app.fetch,
  hostname: process.env.LISTEN_HOST ?? "127.0.0.1",
  port: Number(process.env.PORT ?? 8420),
});
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, () => {
    server.close();
    if ("closeAllConnections" in server) {
      setTimeout(() => server.closeAllConnections(), 1000).unref();
    }
  });
}

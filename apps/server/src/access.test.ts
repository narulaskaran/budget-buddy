import { expect, test } from "vitest";
import {
  allowedHost,
  normalizePath,
  originMatches,
  parseHostHeader,
  parseOrigin,
  peerAllowed,
  requestScheme,
} from "./access.ts";
import { serve } from "@hono/node-server";
import { once } from "node:events";
import { connect } from "node:net";
import { withApp } from "./test-app.ts";

test("allows localhost, private, tailscale and listed names", () => {
  for (const host of [
    "localhost",
    "LOCALHOST",
    "localhost:8420",
    "127.0.0.1",
    "127.0.0.1:8420",
    "10.0.0.8",
    "192.168.1.20:9000",
    "172.16.0.4",
    "100.64.1.2",
    "[::1]",
    "[::1]:8420",
    "[fd12:3456:789a::1]",
    "[::ffff:127.0.0.1]",
    "budget.test",
    "BUDGET.TEST:443",
  ])
    expect(allowedHost(host, ["budget.test"]), host).not.toBeNull();
});

test("refuses awkward or foreign Host values", () => {
  for (const host of [
    undefined,
    "",
    "example.com",
    "localhost.",
    "localhost ",
    " localhost",
    "user@localhost",
    "127.1",
    "0x7f.1",
    "2130706433",
    "127.00.0.1",
    "127.0.0.1.1",
    "8.8.8.8",
    "172.15.0.1",
    "172.32.0.1",
    "100.63.0.1",
    "100.128.0.1",
    "1.1.1.1:8420",
    "[::1",
    "::1",
    "[fe80::1]",
    "[fc0::1]",
    "localhost:0",
    "localhost:08420",
    "localhost:99999",
    "budget.test.evil",
    "evil-budget.test",
  ])
    expect(allowedHost(host, ["budget.test"]), String(host)).toBeNull();
  expect(parseHostHeader("localhost,localhost")).toBeNull();
});

test("origin must match scheme, host and port", () => {
  const host = parseHostHeader("localhost:8420")!;
  expect(
    originMatches(parseOrigin("http://localhost:8420")!, host, "http"),
  ).toBe(true);
  expect(parseOrigin(undefined)).toBeNull();
  expect(parseOrigin("null")).toBeNull();
  expect(parseOrigin("http://localhost:8420/path")).toBeNull();
  expect(parseOrigin("")).toBeNull();
  expect(
    originMatches(parseOrigin("https://localhost:8420")!, host, "http"),
  ).toBe(false);
  expect(
    originMatches(parseOrigin("http://evil.test:8420")!, host, "http"),
  ).toBe(false);
  expect(
    originMatches(parseOrigin("http://localhost:9999")!, host, "http"),
  ).toBe(false);
  expect(
    originMatches(
      parseOrigin("https://budget.test")!,
      parseHostHeader("budget.test")!,
      "http",
      "https://budget.test",
    ),
  ).toBe(true);
});

test("scheme comes only from whether the socket is encrypted", () => {
  expect(requestScheme(false)).toBe("http");
  expect(requestScheme(true)).toBe("https");
});

test("public peers are refused when the address is visible", () => {
  expect(peerAllowed("127.0.0.1")).toBe(true);
  expect(peerAllowed("::ffff:192.168.0.9")).toBe(true);
  expect(peerAllowed("100.64.0.8")).toBe(true);
  expect(peerAllowed("8.8.8.8")).toBe(false);
  expect(peerAllowed("2001:4860:4860::8888")).toBe(false);
  expect(peerAllowed(undefined)).toBe(true);
});

test("paths that do not decode cleanly are refused", () => {
  expect(normalizePath("/%6dcp/x")).toBe("/mcp/x");
  expect(normalizePath("/%61pi/v1/status")).toBe("/api/v1/status");
  expect(normalizePath("/%256dcp/x")).toBe("/%6dcp/x");
  for (const path of [
    "/%6dcp/%FF",
    "/%61pi/v1/items/%FF",
    "/%2Fmcp",
    "/mcp/%5C",
    "/mcp/%00",
    "/mcp/%",
  ])
    expect(normalizePath(path), path).toBeNull();
});

test("undecodable paths are refused on a real socket before routing", async () => {
  const ctx = withApp();
  const server = serve({
    fetch: ctx.app.fetch,
    hostname: "127.0.0.1",
    port: 0,
  });
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error("port");
    const mcp = await raw(
      address.port,
      "GET /%6dcp/%FF HTTP/1.1\r\nHost: localhost\r\nOrigin: https://example.com\r\nConnection: close\r\n\r\n",
    );
    expect(mcp).toMatch(/ 400 /);
    expect(mcp.toLowerCase()).toContain("cache-control: no-store");
    expect(mcp).toContain('"code":"bad_request"');
    expect(mcp).not.toContain("MCP is not available yet.");
    const api = await raw(
      address.port,
      "GET /%61pi/v1/items/%FF HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
    );
    expect(api).toMatch(/ 400 /);
    expect(api.toLowerCase()).toContain("cache-control: no-store");
    for (const path of ["/mcp/%2F", "/mcp/%5C", "/mcp/%00", "/mcp/%"]) {
      const response = await raw(
        address.port,
        "GET " +
          path +
          " HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
      );
      expect(response, path).toMatch(/ 400 /);
    }
    const doubled = await raw(
      address.port,
      "GET /%256dcp HTTP/1.1\r\nHost: localhost\r\nOrigin: https://example.com\r\nConnection: close\r\n\r\n",
    );
    expect(doubled).toMatch(/ 404 /);
    expect(doubled).not.toContain("MCP is not available yet.");
    expect(ctx.logs.join("\n")).toContain("[malformed]");
    expect(ctx.logs.join("\n")).not.toContain("%FF");
  } finally {
    server.close();
    ctx.close();
  }
});

test("HTTP/1.0 without Host, duplicate Host and public Host are refused on a real socket", async () => {
  const ctx = withApp();
  const server = serve({
    fetch: ctx.app.fetch,
    hostname: "127.0.0.1",
    port: 0,
  });
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error("port");
    expect(
      await raw(
        address.port,
        "GET /healthz HTTP/1.0\r\nConnection: close\r\n\r\n",
      ),
    ).toMatch(/^HTTP\/1\.[01] 403/);
    expect(
      await raw(
        address.port,
        "GET /healthz HTTP/1.1\r\nHost: localhost\r\nHost: localhost\r\nConnection: close\r\n\r\n",
      ),
    ).toMatch(/ 403 /);
    expect(
      await raw(
        address.port,
        "GET /healthz HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n",
      ),
    ).toMatch(/ 403 /);
    expect(
      await raw(
        address.port,
        "GET /healthz HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n",
      ),
    ).toMatch(/ 200 /);
    expect(
      await raw(
        address.port,
        "GET http://example.com/api/v1/status HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
      ),
    ).toMatch(/ 403 /);
    expect(
      await raw(
        address.port,
        "POST https://localhost:" +
          address.port +
          "/api/v1/status HTTP/1.1\r\nHost: localhost\r\nOrigin: https://localhost:" +
          address.port +
          "\r\nConnection: close\r\n\r\n",
      ),
    ).toMatch(/ 403 /);
  } finally {
    server.close();
    ctx.close();
  }
});

function raw(port: number, payload: string) {
  return new Promise<string>((resolve, reject) => {
    const socket = connect(port, "127.0.0.1", () => socket.write(payload));
    let data = "";
    socket.on("data", (chunk) => {
      data += chunk;
    });
    socket.on("end", () => resolve(data));
    socket.on("error", reject);
    socket.setTimeout(2000, () => {
      socket.destroy();
      resolve(data);
    });
  });
}

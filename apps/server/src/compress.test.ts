import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  brotliCompressSync,
  brotliDecompressSync,
  gunzipSync,
} from "node:zlib";
import { expect, test } from "vitest";
import { acceptedEncoding, compressed } from "./compress.ts";
import { headers, withApp } from "./test-app.ts";

const all = "gzip, deflate, br, zstd";
const bytes = async (response: Response) =>
  Buffer.from(await response.arrayBuffer());

test("the header's own preferences are kept", () => {
  expect(acceptedEncoding(all)).toBe("br");
  expect(acceptedEncoding("gzip")).toBe("gzip");
  expect(acceptedEncoding("br;q=0, GZIP;q=0.5")).toBe("gzip");
  expect(acceptedEncoding("*")).toBe("br");
  expect(acceptedEncoding("br;q=0, *")).toBe("gzip");
  for (const none of [undefined, "", "identity", "gzip;q=0", "deflate"])
    expect(acceptedEncoding(none)).toBeUndefined();
});

test("a large answer is compressed and says so, a small one is left", async () => {
  const { app } = withApp();
  const get = (path: string, accept?: string) =>
    app.request(path, {
      headers: headers(accept ? { "accept-encoding": accept } : {}),
    });
  const plain = await get("/api/v1/category-groups?limit=100");
  const text = await plain.text();
  expect(text.length).toBeGreaterThan(1024);
  expect(plain.headers.get("content-encoding")).toBeNull();
  expect(plain.headers.get("vary")).toBe("Accept-Encoding");

  const small = await get("/api/v1/category-groups?limit=100", all);
  expect(small.headers.get("content-encoding")).toBe("br");
  expect(small.headers.get("vary")).toBe("Accept-Encoding");
  expect(small.headers.get("cache-control")).toBe("no-store");
  expect(small.headers.get("x-content-type-options")).toBe("nosniff");
  expect(small.headers.get("content-type")).toBe(
    plain.headers.get("content-type"),
  );
  const body = await bytes(small);
  expect(body.length).toBeLessThan(text.length / 2);
  expect(brotliDecompressSync(body).toString()).toBe(text);
  const gzip = await get("/api/v1/category-groups?limit=100", "gzip");
  expect(gunzipSync(await bytes(gzip)).toString()).toBe(text);

  const status = await get("/healthz", all);
  expect(status.headers.get("content-encoding")).toBeNull();
  expect(status.status).toBe(200);
});

test("downloads are compressed as they are written", async () => {
  const { app } = withApp();
  for (const path of [
    "/api/v1/exports/transactions.csv",
    "/api/v1/exports/everything.json",
  ]) {
    const get = (accept: string) =>
      app.request(path, { headers: headers({ "accept-encoding": accept }) });
    const saved = await get(all);
    expect(saved.status, path).toBe(200);
    expect(saved.headers.get("content-encoding")).toBe("gzip");
    expect(saved.headers.get("content-disposition")).toMatch(/^attachment/);
    const text = gunzipSync(await bytes(saved)).toString();
    const plain = await get("br");
    expect(plain.headers.get("content-encoding")).toBeNull();
    const made = /"exportedAt":\s*"[^"]*"/;
    expect(text.replace(made, "")).toBe(
      (await bytes(plain)).toString().replace(made, ""),
    );
  }
});

test("a reader that leaves stops the writer", async () => {
  let stopped = false;
  const body = new ReadableStream({
    async pull(to) {
      await new Promise((resolve) => setTimeout(resolve, 1));
      to.enqueue(randomBytes(65536));
    },
    cancel: () => void (stopped = true),
  });
  const answer = await compressed(
    new Response(body, {
      headers: {
        "content-type": "text/csv",
        "content-disposition": "attachment",
      },
    }),
    all,
  );
  const reader = answer.body!.getReader();
  await reader.read();
  await reader.cancel();
  await expect.poll(() => stopped).toBe(true);
});

test("a built file is sent as its compressed copy, with every header", async () => {
  const { app, dir } = withApp();
  const assets = join(dir, "web", "assets");
  mkdirSync(assets, { recursive: true });
  const code = "export const x = 1;\n".repeat(200);
  writeFileSync(join(assets, "app-abc123.js"), code);
  writeFileSync(join(assets, "app-abc123.js.br"), brotliCompressSync(code));
  const get = (accept: string) =>
    app.request("/assets/app-abc123.js", {
      headers: headers({ "accept-encoding": accept }),
    });
  const br = await get(all);
  expect(br.headers.get("content-encoding")).toBe("br");
  expect(br.headers.get("content-type")).toMatch(/javascript/);
  expect(br.headers.get("cache-control")).toMatch(/immutable/);
  expect(br.headers.get("content-security-policy")).toBeTruthy();
  expect(brotliDecompressSync(await bytes(br)).toString()).toBe(code);
  const plain = await get("identity");
  expect(plain.headers.get("content-encoding")).toBeNull();
  expect(plain.headers.get("vary")).toBe("Accept-Encoding");
  expect(await plain.text()).toBe(code);
});

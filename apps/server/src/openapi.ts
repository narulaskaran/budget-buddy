import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createApp, openApiDocument } from "./app.ts";
import { open } from "@budget-buddy/db/database";

export function buildOpenApi() {
  const db = open(":memory:");
  try {
    const app = createApp({
      db,
      today: () => "2026-01-01",
      allowedHosts: [],
      version: "0.0.0",
      dataMode: "mock",
      plaidKeysSet: false,
      secretKeySet: false,
      webRoot: resolve(import.meta.dirname, "../../web/dist"),
      log: () => {},
    });
    return openApiDocument(app);
  } finally {
    db.close();
  }
}

export function writeOpenApi(
  file = resolve(import.meta.dirname, "../../../openapi/openapi.json"),
) {
  mkdirSync(resolve(file, ".."), { recursive: true });
  writeFileSync(file, JSON.stringify(buildOpenApi(), null, 2) + "\n");
}

if (process.argv[1] && fileURL(process.argv[1]) === import.meta.filename)
  writeOpenApi();

function fileURL(path: string) {
  return resolve(path);
}

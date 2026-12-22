import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "vitest";
import { generateSchema } from "../generate-schema.mjs";

test("fixture.schema.ts is produced by generateSchema", () => {
  const doc = JSON.parse(
    readFileSync(
      resolve(import.meta.dirname, "../fixture.openapi.json"),
      "utf8",
    ),
  );
  const generated = generateSchema(doc).replace(
    "Generated from openapi/openapi.json.",
    "Generated from fixture.openapi.json.",
  );
  const committed = readFileSync(
    resolve(import.meta.dirname, "fixture.schema.ts"),
    "utf8",
  );
  expect(generated).toBe(committed);
});

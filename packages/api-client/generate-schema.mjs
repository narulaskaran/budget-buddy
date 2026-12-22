import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const doc = JSON.parse(
  readFileSync(resolve(root, "openapi/openapi.json"), "utf8"),
);
const schemas = doc.components?.schemas ?? {};

function ts(schema) {
  if (!schema) return "unknown";
  const wrap = (value) => (schema.nullable ? value + " | null" : value);
  if (schema.$ref) return wrap(schema.$ref.split("/").pop());
  if (schema.enum)
    return wrap(schema.enum.map((value) => JSON.stringify(value)).join(" | "));
  if (schema.type === "array") return wrap(ts(schema.items) + "[]");
  if (
    schema.type === "object" ||
    schema.properties ||
    schema.additionalProperties
  ) {
    const required = new Set(schema.required ?? []);
    const fields = Object.entries(schema.properties ?? {}).map(
      ([name, value]) => {
        const optional = required.has(name) ? "" : "?";
        return `  ${name}${optional}: ${ts(value)};`;
      },
    );
    if (
      schema.additionalProperties &&
      typeof schema.additionalProperties === "object"
    )
      fields.push(`  [key: string]: ${ts(schema.additionalProperties)};`);
    return wrap(`{\n${fields.join("\n")}\n}`);
  }
  if (schema.type === "integer" || schema.type === "number")
    return wrap("number");
  if (schema.type === "boolean") return wrap("boolean");
  if (schema.type === "string") return wrap("string");
  return wrap("unknown");
}

let out = "// Generated from openapi/openapi.json. Do not edit by hand.\n\n";
for (const [name, schema] of Object.entries(schemas)) {
  out += `export type ${name} = ${ts(schema)};\n\n`;
}
out += "export type Page<T> = { items: T[]; nextCursor: string | null };\n";
writeFileSync(resolve(root, "packages/api-client/src/schema.ts"), out);

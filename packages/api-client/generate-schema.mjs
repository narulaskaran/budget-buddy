import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const METHODS = [
  "get",
  "put",
  "post",
  "delete",
  "options",
  "head",
  "patch",
  "trace",
];

export function generateSchema(doc) {
  const schemas = doc.components?.schemas ?? {};
  let out = "// Generated from openapi/openapi.json. Do not edit by hand.\n\n";
  for (const [name, schema] of Object.entries(schemas)) {
    out += `export type ${name} = ${ts(schema)};\n\n`;
  }
  out += "export type Page<T> = { items: T[]; nextCursor: string | null };\n\n";
  out += "export interface paths {\n";
  for (const [path, item] of Object.entries(doc.paths ?? {})) {
    out += `  ${JSON.stringify(path)}: {\n`;
    out +=
      "    parameters: {\n      query?: never;\n      header?: never;\n      path?: never;\n      cookie?: never;\n    };\n";
    for (const method of METHODS) {
      const op = item[method];
      if (!op) {
        out += `    ${method}?: never;\n`;
        continue;
      }
      out += `    ${method}: {\n`;
      out += "      parameters: {\n";
      out += `        ${queryField(op.parameters)};\n`;
      out += "        header?: never;\n";
      out += `        ${pathField(op.parameters)};\n`;
      out += "        cookie?: never;\n";
      out += "      };\n";
      out += `      ${bodyField(op.requestBody)};\n`;
      out += "      responses: {\n";
      for (const [status, response] of Object.entries(op.responses ?? {})) {
        const content = response.content ?? {};
        out += `        ${status}: {\n          headers: { [name: string]: unknown };\n          content: {\n`;
        for (const [media, body] of Object.entries(content)) {
          out += `            ${JSON.stringify(media)}: ${ts(body.schema)};\n`;
        }
        out += "          };\n        };\n";
      }
      out += "      };\n    };\n";
    }
    out += "  };\n";
  }
  out += "}\n";
  return out;
}

function queryField(parameters) {
  const query = (parameters ?? []).filter((item) => item.in === "query");
  if (!query.length) return "query?: never";
  const required = query.some((item) => item.required);
  const fields = query.map((item) => {
    const optional = item.required ? "" : "?";
    return `${ident(item.name)}${optional}: ${ts(item.schema)}`;
  });
  return `query${required ? "" : "?"}: { ${fields.join("; ")} }`;
}

function pathField(parameters) {
  const path = (parameters ?? []).filter((item) => item.in === "path");
  if (!path.length) return "path?: never";
  const fields = path.map((item) => `${ident(item.name)}: ${ts(item.schema)}`);
  return `path: { ${fields.join("; ")} }`;
}

function bodyField(body) {
  if (!body?.content) return "requestBody?: never";
  const parts = Object.entries(body.content).map(
    ([media, value]) => `${JSON.stringify(media)}: ${ts(value.schema)}`,
  );
  const inner = `{ content: { ${parts.join("; ")} } }`;
  return body.required ? `requestBody: ${inner}` : `requestBody?: ${inner}`;
}

function ident(name) {
  return /^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name);
}

function ts(schema) {
  if (!schema) return "unknown";
  const wrap = (value) => (schema.nullable ? value + " | null" : value);
  if (schema.$ref) return wrap(schema.$ref.split("/").pop());
  if (schema.enum)
    return wrap(schema.enum.map((value) => JSON.stringify(value)).join(" | "));
  // An extended component is `allOf`; a choice of bodies is `anyOf`.
  const parts = schema.allOf ?? schema.anyOf ?? schema.oneOf;
  if (parts) {
    const joined = parts
      .map((part) => ts(part))
      .join(schema.allOf ? " & " : " | ");
    return schema.nullable ? `(${joined}) | null` : joined;
  }
  if (schema.type === "array") {
    const item = ts(schema.items);
    return wrap((/ [&|] /.test(item) ? `(${item})` : item) + "[]");
  }
  if (
    schema.type === "object" ||
    schema.properties ||
    schema.additionalProperties
  ) {
    const required = new Set(schema.required ?? []);
    const fields = Object.entries(schema.properties ?? {}).map(
      ([name, value]) => {
        const optional = required.has(name) ? "" : "?";
        return `${ident(name)}${optional}: ${ts(value)}`;
      },
    );
    if (
      schema.additionalProperties &&
      typeof schema.additionalProperties === "object"
    )
      fields.push(`[key: string]: ${ts(schema.additionalProperties)}`);
    return wrap(`{ ${fields.join("; ")} }`);
  }
  if (schema.type === "integer" || schema.type === "number")
    return wrap("number");
  if (schema.type === "boolean") return wrap("boolean");
  if (schema.type === "string") return wrap("string");
  return wrap("unknown");
}

export function writeSchema(
  doc = JSON.parse(readFileSync(resolve(root, "openapi/openapi.json"), "utf8")),
  file = resolve(root, "packages/api-client/src/schema.ts"),
) {
  writeFileSync(file, generateSchema(doc));
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  if (process.argv[2] === "--stdout")
    process.stdout.write(
      generateSchema(
        JSON.parse(readFileSync(resolve(root, "openapi/openapi.json"), "utf8")),
      ),
    );
  else writeSchema();
}

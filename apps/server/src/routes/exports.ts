import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import {
  exportStream,
  exportedRange,
  type ExportRequest,
} from "@budget-buddy/db/exports";
import { parseFilterQuery } from "@budget-buddy/db/filters";
import type { AppDeps } from "../app.ts";
import { ErrorSchema } from "./common.ts";
import { FilterQuery, asApi } from "./transactions.ts";

const file = (type: string, description: string) => ({
  200: {
    description,
    headers: {
      "content-disposition": {
        schema: { type: "string" as const },
        description: "Names the file, with its dates.",
      },
    },
    content: { [type]: { schema: z.string() } },
  },
});

const csv = createRoute({
  method: "get",
  path: "/api/v1/exports/transactions.csv",
  request: { query: FilterQuery.omit({ cursor: true, limit: true }).strict() },
  responses: {
    ...file(
      "text/csv",
      "One row for each ledger line that matches, newest first. The columns are in docs/exports.md.",
    ),
    400: {
      description: "Invalid query",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});
const json = createRoute({
  method: "get",
  path: "/api/v1/exports/everything.json",
  request: { query: z.object({}).strict() },
  responses: file(
    "application/json",
    "Accounts, transactions, budgets, rules and the rest, without keys or raw bank records. Described in docs/exports.md.",
  ),
});

export function registerExports(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  { db, today }: AppDeps,
) {
  const send = (request: ExportRequest, type: string, name: string) =>
    new Response(exportStream(request), {
      headers: {
        "content-type": type,
        "content-disposition": `attachment; filename="${name}"`,
      },
    });
  app.openapi(csv, (c) => {
    try {
      const filter = parseFilterQuery(
        c.req.valid("query") as Record<string, string | undefined>,
      );
      const { from, to } = exportedRange(db, filter, today());
      return send(
        { kind: "csv", file: db.name, filter },
        "text/csv; charset=utf-8",
        `budget-buddy-transactions_${from}_to_${to}_saved-${today()}.csv`,
      ) as never;
    } catch (error) {
      return asApi(error);
    }
  });
  app.openapi(
    json,
    () =>
      send(
        {
          kind: "json",
          file: db.name,
          exportedAt: new Date().toISOString(),
        },
        "application/json; charset=utf-8",
        `budget-buddy-everything_saved-${today()}.json`,
      ) as never,
  );
}

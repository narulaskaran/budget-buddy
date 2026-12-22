import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import type { AppDeps } from "../app.ts";
import { ApiError } from "../errors.ts";
import { ErrorSchema } from "./common.ts";

const Copy = z
  .object({
    name: z.string().openapi({ description: "File name in the backup folder" }),
    at: z.string(),
    sizeBytes: z.number().int(),
    upgrade: z.boolean().openapi({ description: "Made before a migration" }),
    damaged: z.boolean(),
    kept: z.enum(["daily", "weekly", "upgrade", "extra"]),
  })
  .openapi("BackupCopy");

const Backups = z
  .object({
    folder: z.string(),
    items: z.array(Copy),
    lastAttempt: z
      .object({
        ok: z.boolean(),
        at: z.string(),
        message: z.string().nullable(),
      })
      .nullable(),
    warning: z.enum(["failed", "missing", "old"]).nullable(),
  })
  .openapi("Backups");

const json = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/backups",
  responses: {
    200: json("Backups, newest first", Backups),
    404: json("Not available", ErrorSchema),
  },
});

const backUpRoute = createRoute({
  method: "post",
  path: "/api/v1/backups",
  responses: {
    200: json("Backed up", Backups),
    404: json("Not available", ErrorSchema),
    500: json("The backup failed. Nothing was changed.", ErrorSchema),
  },
});

export function registerBackups(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  deps: AppDeps,
) {
  const service = () => {
    if (deps.backups) return deps.backups;
    throw new ApiError(404, "not_found", "Backups are not available.");
  };
  app.openapi(listRoute, (c) => c.json(service().overview(), 200));
  app.openapi(backUpRoute, async (c) => {
    const backups = service();
    try {
      await backups.backUpNow();
    } catch {
      throw new ApiError(
        500,
        "backup_failed",
        backups.overview().lastAttempt?.message ??
          "The backup couldn't be written.",
      );
    }
    return c.json(backups.overview(), 200);
  });
}

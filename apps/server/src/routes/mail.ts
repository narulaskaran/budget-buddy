import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { HttpBindings } from "@hono/node-server";
import type { AppDeps } from "../app.ts";
import { ApiError } from "../errors.ts";
import { ErrorSchema } from "./common.ts";

const Mail = z
  .object({
    /** False with demo data, which reaches no mailbox. */
    available: z.boolean(),
    checking: z.boolean(),
    mailbox: z
      .object({
        address: z.string(),
        checkedAt: z.string().nullable(),
        error: z.string().nullable(),
        signInAgain: z.boolean(),
        unsigned: z.number().int().openapi({
          description:
            "Emails that said they were from Venmo but did not carry its signature. They were not read.",
        }),
      })
      .nullable(),
  })
  .openapi("Mail");

const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});
const ok = <T extends z.ZodType>(schema: T) => ({
  200: { description: "Done", content: json(schema) },
});
const failures = Object.fromEntries(
  (
    [
      [400, "Google refused, or the answer could not be used"],
      [409, "The sign-in has run out"],
      [503, "Not available"],
    ] as const
  ).map(([status, description]) => [
    status,
    { description, content: json(ErrorSchema) },
  ]),
);
const Done = z.object({ ok: z.literal(true), message: z.string() });

const statusRoute = createRoute({
  method: "get",
  path: "/api/v1/mail",
  responses: { ...ok(Mail), ...failures },
});
const beginRoute = createRoute({
  method: "post",
  path: "/api/v1/mail/sign-in",
  request: {
    body: {
      required: true,
      content: json(
        z
          .object({
            clientId: z.string().trim().min(1).max(500),
            clientSecret: z.string().trim().min(1).max(500),
          })
          .partial()
          .strict(),
      ),
    },
  },
  responses: { ...ok(z.object({ url: z.string() })), ...failures },
});
const finishRoute = createRoute({
  method: "post",
  path: "/api/v1/mail/sign-in/finish",
  request: {
    body: {
      required: true,
      content: json(
        z.object({ address: z.string().min(1).max(5000) }).strict(),
      ),
    },
  },
  responses: { ...ok(Mail), ...failures },
});
const checkRoute = createRoute({
  method: "post",
  path: "/api/v1/mail/check",
  responses: { ...ok(Mail), ...failures },
});
const disconnectRoute = createRoute({
  method: "post",
  path: "/api/v1/mail/disconnect",
  responses: { ...ok(Done), ...failures },
});

export function registerMail(
  app: OpenAPIHono<{ Bindings: HttpBindings }>,
  deps: AppDeps,
) {
  const mail = () => {
    if (!deps.mail)
      throw new ApiError(503, "unavailable", "Email is not available here.");
    return deps.mail;
  };
  const view = () => {
    if (!deps.mail) return { available: false, checking: false, mailbox: null };
    const { mailbox, checking } = deps.mail.status();
    return {
      available: true,
      checking,
      mailbox: mailbox && {
        address: mailbox.address,
        checkedAt: mailbox.checkedAt,
        error: mailbox.error,
        signInAgain: mailbox.signInAgain,
        unsigned: mailbox.unsigned,
      },
    };
  };
  app.openapi(statusRoute, (c) => c.json(view(), 200));
  app.openapi(beginRoute, (c) => {
    const { clientId, clientSecret } = c.req.valid("json");
    return c.json(
      mail().begin(
        clientId && clientSecret ? { clientId, clientSecret } : undefined,
      ),
      200,
    );
  });
  app.openapi(finishRoute, async (c) => {
    await mail().finish(c.req.valid("json").address);
    return c.json(view(), 200);
  });
  app.openapi(checkRoute, async (c) => {
    await mail().check();
    return c.json(view(), 200);
  });
  app.openapi(disconnectRoute, async (c) => {
    const { revoked } = await mail().disconnect();
    return c.json(
      {
        ok: true as const,
        message: revoked
          ? "What was learned from the emails stays."
          : "The key is gone from here. Google did not confirm: check Third-party access in your Google account.",
      },
      200,
    );
  });
}

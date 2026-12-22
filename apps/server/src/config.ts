import { isIPv4 } from "node:net";
import { resolve } from "node:path";
import { parseKey } from "@budget-buddy/db/secrets";

export function config(env: NodeJS.ProcessEnv) {
  const port = Number(env.PORT ?? 8420);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error("PORT must be a number between 1 and 65535.");
  for (const field of ["BIND_ADDRESS", "LISTEN_HOST"])
    if (env[field] && !isIPv4(env[field]))
      throw Error(field + " must be an IPv4 address.");
  if (
    env.ALLOWED_HOSTS?.split(",").some(
      (h) =>
        !/^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(
          h.trim(),
        ),
    ) &&
    env.ALLOWED_HOSTS
  )
    throw Error(
      "ALLOWED_HOSTS needs comma-separated host names without ports or URLs.",
    );
  if (env.TZ)
    try {
      new Intl.DateTimeFormat("en", { timeZone: env.TZ });
    } catch {
      throw Error("TZ must be a time zone such as UTC.");
    }
  if (
    env.PLAID_ENV &&
    !["sandbox", "production", "mock"].includes(env.PLAID_ENV)
  )
    throw Error("PLAID_ENV must be sandbox, production or mock.");
  if (!!env.PLAID_CLIENT_ID !== !!env.PLAID_SECRET)
    throw Error(
      "Set PLAID_CLIENT_ID and PLAID_SECRET together or leave both empty.",
    );
  if (env.SECRET_KEY) parseKey(env.SECRET_KEY);
  return {
    port,
    hostname: env.LISTEN_HOST ?? "127.0.0.1",
    paths: {
      file: resolve(env.DATA_DIR ?? "data", "budget-buddy.db"),
      backups: resolve(env.BACKUP_DIR ?? "backups"),
      secret: env.SECRET_KEY,
    },
  };
}

// Check every hour so a restart or daylight saving change cannot skip a day.
export function daily(save: () => unknown) {
  let day = "";
  return (date = new Date()) => {
    const today = date.toDateString();
    if (day !== today) {
      try {
        save();
        day = today;
      } catch (error) {
        console.error(
          error instanceof Error ? error.message : "",
          "Daily backup failed. Check free space and backup directory permissions. Retrying in one hour.",
        );
      }
    }
  };
}

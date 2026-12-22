import { isIP, isIPv4 } from "node:net";
import { resolve } from "node:path";
import { parseKey } from "@budget-buddy/db/secrets";
import { hostAllowed, parseOrigin } from "./access.ts";

export function config(env: NodeJS.ProcessEnv) {
  const port = Number(env.PORT ?? 8420);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error("PORT must be a number between 1 and 65535.");
  for (const field of ["BIND_ADDRESS", "LISTEN_HOST"])
    if (env[field] && !isIPv4(env[field]))
      throw Error(field + " must be an IPv4 address.");
  const allowedHosts = (env.ALLOWED_HOSTS ?? "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  if (
    allowedHosts.some(
      (host) =>
        isIP(host) !== 0 ||
        !/^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(
          host,
        ),
    )
  )
    throw Error(
      "ALLOWED_HOSTS needs comma-separated host names without ports, URLs or IP addresses.",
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
  if (env.DATA_MODE && env.DATA_MODE !== "demo")
    throw Error("DATA_MODE must be demo or left empty.");
  if (env.SECRET_KEY) parseKey(env.SECRET_KEY);
  if (env.APP_ORIGIN) parseAppOrigin(env.APP_ORIGIN, allowedHosts);
  return {
    port,
    hostname: env.LISTEN_HOST ?? "127.0.0.1",
    allowedHosts,
    appOrigin: env.APP_ORIGIN || undefined,
    dataMode: env.PLAID_ENV ?? "mock",
    demo: env.DATA_MODE === "demo",
    plaidKeysSet: Boolean(env.PLAID_CLIENT_ID && env.PLAID_SECRET),
    timeZone: env.TZ ?? "UTC",
    bindAddress: env.BIND_ADDRESS,
    paths: {
      file: resolve(env.DATA_DIR ?? "data", "budget-buddy.db"),
      backups: resolve(env.BACKUP_DIR ?? "backups"),
      secret: env.SECRET_KEY,
    },
  };
}

function parseAppOrigin(value: string, allowedHosts: readonly string[]) {
  const origin = parseOrigin(value);
  if (!origin)
    throw Error(
      "APP_ORIGIN must be an origin such as https://budget.example, with no path.",
    );
  if (!hostAllowed(origin.host, allowedHosts))
    throw Error(
      "APP_ORIGIN host must be localhost, a private address, or a name in ALLOWED_HOSTS.",
    );
}

export function calendarToday(timeZone: string, now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function bindWarning(bindAddress: string | undefined) {
  if (bindAddress === "0.0.0.0")
    return "Warning: published on all IPv4 interfaces without authentication.";
}

// Check every hour so a restart or daylight saving change cannot skip a day.
export function daily(save: () => unknown) {
  let day = "";
  return async (date = new Date()) => {
    const today = date.toDateString();
    if (day !== today) {
      try {
        await save();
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

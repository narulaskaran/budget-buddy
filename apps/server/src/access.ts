import { isIP } from "node:net";

export type HostName = { name: string; port: number | null };

const LOCALHOST = new Set(["localhost"]);

export function allowedHost(
  raw: string | undefined,
  allowedNames: readonly string[],
): HostName | null {
  if (!raw) return null;
  const parsed = parseHostHeader(raw);
  if (!parsed) return null;
  if (hostAllowed(parsed.name, allowedNames)) return parsed;
  return null;
}

export function parseHostHeader(raw: string): HostName | null {
  if (!raw || raw !== raw.trim()) return null;
  if (/[\s/@\\]/.test(raw) || raw.includes("..")) return null;
  if (raw.startsWith("[")) return parseIPv6Host(raw);
  const colon = raw.lastIndexOf(":");
  if (colon !== -1 && raw.indexOf(":") === colon) {
    const name = raw.slice(0, colon);
    const port = parsePort(raw.slice(colon + 1));
    if (port === null) return null;
    const host = parseHostName(name);
    return host ? { name: host, port } : null;
  }
  if (raw.includes(":")) return null;
  const host = parseHostName(raw);
  return host ? { name: host, port: null } : null;
}

function parseIPv6Host(raw: string): HostName | null {
  const end = raw.indexOf("]");
  if (end < 2) return null;
  const inner = raw.slice(1, end);
  if (inner.includes("%") || inner.includes(".")) {
    const mapped = ipv4Mapped(inner);
    if (!mapped) return null;
    const rest = raw.slice(end + 1);
    if (!rest) return { name: mapped, port: null };
    if (!rest.startsWith(":")) return null;
    const port = parsePort(rest.slice(1));
    return port === null ? null : { name: mapped, port };
  }
  if (isIP(inner) !== 6) return null;
  const name = inner.toLowerCase();
  const rest = raw.slice(end + 1);
  if (!rest) return { name, port: null };
  if (!rest.startsWith(":")) return null;
  const port = parsePort(rest.slice(1));
  return port === null ? null : { name, port };
}

function ipv4Mapped(inner: string) {
  const lower = inner.toLowerCase();
  if (!lower.startsWith("::ffff:")) return null;
  const v4 = lower.slice(7);
  return isDottedIPv4(v4) ? v4 : null;
}

function parseHostName(name: string) {
  if (!name || name.endsWith(".") || name.startsWith(".")) return null;
  if (isDottedIPv4(name)) return name;
  if (isIP(name)) return null;
  if (
    !/^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(
      name,
    )
  )
    return null;
  return name.toLowerCase();
}

function parsePort(value: string) {
  if (!/^[1-9][0-9]{0,4}$/.test(value)) return null;
  const port = Number(value);
  return port <= 65535 ? port : null;
}

function isDottedIPv4(value: string) {
  const parts = value.split(".");
  if (parts.length !== 4) return false;
  return parts.every(
    (part) => /^(0|[1-9][0-9]{0,2})$/.test(part) && Number(part) <= 255,
  );
}

export function hostAllowed(name: string, allowedNames: readonly string[]) {
  if (LOCALHOST.has(name)) return true;
  if (allowedNames.includes(name)) return true;
  const ip = isIP(name);
  if (ip === 4) return allowedIPv4(name);
  if (ip === 6) return allowedIPv6(name);
  return false;
}

export function allowedIPv4(ip: string) {
  const parts = ip.split(".").map(Number);
  const [a, b] = parts;
  if (a === 127) return true;
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function allowedIPv6(ip: string) {
  const lower = ip.toLowerCase();
  if (lower === "::1") return true;
  const first = firstHextet(lower);
  return first !== null && first >= 0xfc00 && first <= 0xfdff;
}

function firstHextet(ip: string) {
  if (ip.startsWith(":")) return 0;
  const head = ip.split(":")[0] ?? "";
  if (!/^[0-9a-f]{1,4}$/.test(head)) return null;
  return Number.parseInt(head, 16);
}

export function peerAllowed(address: string | undefined) {
  if (!address) return true;
  let ip = address;
  if (ip.startsWith("::ffff:")) ip = ip.slice(7);
  const kind = isIP(ip);
  if (kind === 4) return allowedIPv4(ip);
  if (kind === 6) return allowedIPv6(ip) || ip === "::1";
  return false;
}

export type OriginValue = {
  scheme: string;
  host: string;
  port: number;
};

export function parseOrigin(raw: string | undefined): OriginValue | null {
  if (!raw || raw === "null" || raw !== raw.trim()) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.pathname !== "/" && url.pathname !== "") return null;
  if (raw.includes("/", raw.indexOf("://") + 3)) return null;
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host =
    parseHostName(url.hostname.replace(/^\[|\]$/g, "")) ??
    (isIP(url.hostname.replace(/^\[|\]$/g, "")) === 6
      ? url.hostname.replace(/^\[|\]$/g, "").toLowerCase()
      : null);
  if (!host) {
    const bracket = url.hostname.match(/^\[([^\]]+)\]$/);
    if (!bracket || isIP(bracket[1]) !== 6) return null;
    return {
      scheme: url.protocol.slice(0, -1),
      host: bracket[1].toLowerCase(),
      port: url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80,
    };
  }
  return {
    scheme: url.protocol.slice(0, -1),
    host,
    port: url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80,
  };
}

export function originMatches(
  origin: OriginValue,
  host: HostName,
  scheme: string,
  appOrigin?: OriginValue | string,
) {
  const allowed =
    typeof appOrigin === "string" ? parseOrigin(appOrigin) : appOrigin;
  if (allowed) {
    if (host.name === allowed.host && origin.scheme !== allowed.scheme)
      return false;
    if (
      origin.scheme === allowed.scheme &&
      origin.host === allowed.host &&
      origin.port === allowed.port
    )
      return host.name === allowed.host;
  }
  const hostPort = host.port ?? (scheme === "https" ? 443 : 80);
  return (
    origin.scheme === scheme &&
    origin.host === host.name &&
    origin.port === hostPort
  );
}

export function normalizePath(path: string) {
  const decoded: string[] = [];
  for (const segment of path.split("/")) {
    if (segment === "") {
      decoded.push(segment);
      continue;
    }
    if (/%(?![0-9A-Fa-f]{2})/.test(segment)) return null;
    let value: string;
    try {
      value = decodeURIComponent(segment);
    } catch {
      return null;
    }
    if (/[\0/\\]/.test(value)) return null;
    decoded.push(value);
  }
  return "/" + decoded.filter(Boolean).join("/");
}

export function requestScheme(encrypted: boolean) {
  return encrypted ? "https" : "http";
}

export function rawTargetAllowed(target: string | undefined) {
  return Boolean(target && target.startsWith("/"));
}

export function isWrite(method: string) {
  return !["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase());
}

export function isMcpPath(path: string) {
  return path === "/mcp" || path.startsWith("/mcp/");
}

export const securityHeaders = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cross-Origin-Opener-Policy": "same-origin",
} as const;

/**
 * The Connections page alone may load Plaid Link: its script, its frame and
 * the frame's calls. A bank's own sign-in opens in a window from that frame.
 */
export const connectionsHeaders = {
  ...securityHeaders,
  "Content-Security-Policy": securityHeaders["Content-Security-Policy"]
    .replace("script-src 'self'", "script-src 'self' https://cdn.plaid.com")
    .replace(
      "connect-src 'self'",
      "connect-src 'self' https://production.plaid.com https://sandbox.plaid.com; frame-src https://cdn.plaid.com",
    ),
  "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
} as const;

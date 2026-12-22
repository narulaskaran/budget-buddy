export type RequestLog = {
  method: string;
  route: string;
  status: number;
  ms: number;
};

export function requestPath(url: string) {
  try {
    return new URL(url).pathname;
  } catch {
    return url.split("?")[0] ?? url;
  }
}

export function decodeLenient(text: string, cap = 4) {
  let current = text;
  for (let i = 0; i < cap; i++) {
    const next = current.replace(/%[0-9A-Fa-f]{2}/g, (hex) =>
      String.fromCharCode(Number.parseInt(hex.slice(1), 16)),
    );
    if (next === current) break;
    current = next;
  }
  return current;
}

export function redactSecrets(text: string, secrets: readonly string[]) {
  let out = decodeLenient(text);
  for (const secret of secrets) {
    if (!secret) continue;
    out = out.split(secret).join("[redacted]");
    const decodedSecret = decodeLenient(secret);
    if (decodedSecret !== secret)
      out = out.split(decodedSecret).join("[redacted]");
  }
  return out.replace(PLAID_TOKEN, "[redacted]");
}

/** Access, public and link tokens, known to us or not. */
const PLAID_TOKEN =
  /(access|public|link)-(sandbox|production|development)-[\w-]+/g;

export function writeLog(
  log: (line: string) => void,
  entry: RequestLog,
  secrets: readonly string[] = [],
) {
  if (entry.route === "/healthz" && entry.status < 400) return;
  log(redactSecrets(JSON.stringify(entry), secrets));
}

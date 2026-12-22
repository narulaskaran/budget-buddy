export type RequestLog = {
  method: string;
  path: string;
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

export function redactSecrets(text: string, secrets: readonly string[]) {
  let out = text;
  for (const secret of secrets) {
    if (!secret) continue;
    out = out.split(secret).join("[redacted]");
    const encoded = encodeURIComponent(secret);
    if (encoded !== secret) out = out.split(encoded).join("[redacted]");
    try {
      const decoded = decodeURIComponent(secret);
      if (decoded !== secret) out = out.split(decoded).join("[redacted]");
    } catch {
      // The secret is not URL-encoded text.
    }
  }
  return out;
}

export function writeLog(
  log: (line: string) => void,
  entry: RequestLog,
  secrets: readonly string[] = [],
) {
  if (entry.path === "/healthz" && entry.status < 400) return;
  log(
    redactSecrets(
      JSON.stringify({
        ...entry,
        path: redactSecrets(entry.path, secrets),
      }),
      secrets,
    ),
  );
}

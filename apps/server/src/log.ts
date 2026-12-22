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

export function writeLog(log: (line: string) => void, entry: RequestLog) {
  if (entry.path === "/healthz" && entry.status < 400) return;
  log(JSON.stringify(entry));
}

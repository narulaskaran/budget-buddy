export type RequestLog = {
  method: string;
  path: string;
  status: number;
  ms: number;
};

const SECRETISH =
  /(token|secret|password|authorization|api[_-]?key|plaid|bearer)/i;

export function requestPath(url: string) {
  try {
    return new URL(url).pathname;
  } catch {
    return url.split("?")[0] ?? url;
  }
}

export function writeLog(log: (line: string) => void, entry: RequestLog) {
  log(JSON.stringify(entry));
}

export function redact(value: string) {
  return SECRETISH.test(value) ? "[redacted]" : value;
}

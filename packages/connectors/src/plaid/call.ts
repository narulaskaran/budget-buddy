// One Plaid request and its answer. Every failure leaves here as a `BankError`
// whose words are ours; Plaid's own are logged, with secrets taken out.
import { BankError, type FailureKind } from "../errors.ts";
import { send, type HostOptions } from "./host.ts";

export type Json = Record<string, unknown>;

export interface PlaidFailure {
  error_type?: unknown;
  error_code?: unknown;
  error_code_reason?: unknown;
  error_message?: unknown;
  request_id?: unknown;
}

const LOGIN = new Set([
  "ITEM_LOGIN_REQUIRED",
  "ITEM_LOCKED",
  "INVALID_CREDENTIALS",
  "INVALID_MFA",
  "INSUFFICIENT_CREDENTIALS",
  "USER_SETUP_REQUIRED",
  "PASSWORD_RESET_REQUIRED",
]);
const CONSENT = new Set(["USER_PERMISSION_REVOKED", "ACCESS_NOT_GRANTED"]);
const NEVER_WORKS = new Set([
  "INSTITUTION_NOT_ENABLED_IN_ENVIRONMENT",
  "INSTITUTION_NO_LONGER_SUPPORTED",
  "UNAUTHORIZED_INSTITUTION",
  "INSTITUTION_REGISTRATION_REQUIRED",
]);
/** The request never left this machine. */
const UNSENT = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "UND_ERR_CONNECT_TIMEOUT",
]);

const text = (value: unknown) => (typeof value === "string" ? value : "");

export function failureKind(status: number, body: PlaidFailure): FailureKind {
  const code = text(body.error_code);
  if (status === 429 || body.error_type === "RATE_LIMIT_EXCEEDED")
    return "rateLimited";
  if (code === "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION")
    return "changedDuringPagination";
  if (code === "PRODUCT_NOT_READY") return "historyNotReady";
  if (body.error_code_reason === "OAUTH_CONSENT_EXPIRED")
    return "consentExpired";
  if (CONSENT.has(code)) return "consentExpired";
  if (LOGIN.has(code)) return "loginNeeded";
  if (NEVER_WORKS.has(code)) return "refused";
  if (
    status >= 500 ||
    body.error_type === "INSTITUTION_ERROR" ||
    body.error_type === "API_ERROR"
  )
    return "temporarilyDown";
  return "refused";
}

const TOKENS = /(access|public|link)-(sandbox|production|development)-[\w-]+/g;

export function scrub(value: string, secrets: readonly string[]): string {
  let out = value;
  for (const secret of secrets)
    if (secret) out = out.split(secret).join("[redacted]");
  return out.replace(TOKENS, "[redacted]");
}

export type Log = (line: string) => void;

export async function call(
  options: HostOptions,
  log: Log,
  path: string,
  body: Json,
  signal: AbortSignal,
): Promise<Json> {
  const secrets = [
    options.clientId,
    options.secret,
    text(body.access_token),
    text(body.public_token),
  ];
  const report = (fields: Json) =>
    log(scrub(JSON.stringify({ error: "plaid", path, ...fields }), secrets));
  let response: Response;
  let answer: string;
  try {
    response = await send(options, path, body, signal);
    answer = await response.text();
  } catch (error) {
    if (error instanceof BankError || signal.aborted) throw error;
    const cause = (error as { cause?: { code?: unknown } }).cause;
    const reason = text(cause?.code);
    report({ reason: reason || "no reply" });
    throw new BankError("temporarilyDown", { noEffect: UNSENT.has(reason) });
  }
  let data: unknown;
  try {
    data = JSON.parse(answer);
  } catch {
    // The parser's own message would quote the reply, which may hold a token.
    data = null;
  }
  const object =
    data !== null && typeof data === "object" && !Array.isArray(data);
  if (response.ok && object) return data as Json;
  const failure = (object ? data : {}) as PlaidFailure;
  report({
    status: response.status,
    type: failure.error_type,
    code: failure.error_code,
    message: failure.error_message,
    requestId: failure.request_id,
  });
  const after = Number(response.headers.get("retry-after"));
  const code = scrub(text(failure.error_code), secrets);
  throw new BankError(failureKind(response.status, failure), {
    ...(Number.isSafeInteger(after) && after > 0
      ? { retryAfterMs: after * 1000 }
      : {}),
    ...(code ? { providerCode: code } : {}),
    noEffect: Boolean(code) && response.status >= 400 && response.status < 500,
  });
}

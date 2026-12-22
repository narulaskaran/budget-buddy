// Where Plaid requests go. A client of a few calls over `fetch` is far smaller
// than the official `plaid` package, which brings axios and every product.
import { BankError } from "../errors.ts";
import { HISTORY_DAYS } from "../link.ts";

export type PlaidEnvironment = "sandbox" | "production";

export interface ProductionLock {
  /** The owner has re-entered the key's check code. */
  confirmed(): boolean;
  /** The running key is still the one that code was read from. */
  keyMatches(): boolean;
}

export interface HostOptions {
  environment: PlaidEnvironment;
  clientId: string;
  secret: string;
  /** Production answers nothing without it. */
  lock?: ProductionLock;
  /** For tests. It is handed the real address. */
  fetch?: typeof fetch;
}

const SANDBOX_HOST = "https://sandbox.plaid.com";

/** Every call production may receive. Anything else is refused. */
const PRODUCTION_PATHS = new Set([
  "/link/token/create",
  "/item/public_token/exchange",
  "/item/get",
  "/item/remove",
  "/accounts/get",
  "/transactions/sync",
  "/investments/holdings/get",
  "/investments/transactions/get",
]);

const locked = () => new BankError("refused", { noEffect: true });

/**
 * The one way to the production host. It checks the lock, the key behind it,
 * and that a link token asks for the whole history, on the bytes to be sent.
 */
function productionAddress(
  lock: ProductionLock | undefined,
  path: string,
  sent: string,
): string {
  if (!lock?.confirmed() || !lock.keyMatches()) throw locked();
  if (!PRODUCTION_PATHS.has(path)) throw locked();
  if (path === "/link/token/create") {
    const body = JSON.parse(sent) as {
      transactions?: { days_requested?: unknown };
    };
    if (body.transactions?.days_requested !== HISTORY_DAYS) throw locked();
  }
  return "https://production.plaid.com" + path;
}

export async function send(
  options: HostOptions,
  path: string,
  body: object,
  signal: AbortSignal,
): Promise<Response> {
  const sent = JSON.stringify(body);
  let url: string;
  if (options.environment === "production")
    url = productionAddress(options.lock, path, sent);
  else if (options.environment === "sandbox") url = SANDBOX_HOST + path;
  else throw locked();
  return (options.fetch ?? fetch)(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "PLAID-CLIENT-ID": options.clientId,
      "PLAID-SECRET": options.secret,
      "Plaid-Version": "2020-09-14",
    },
    body: sent,
    // Keys and tokens never follow a redirect.
    redirect: "error",
    signal,
  });
}

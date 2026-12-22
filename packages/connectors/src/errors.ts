// Every way a provider call can fail, as the app has to act on it.
const advice = {
  loginNeeded: "Sign in to your bank again: open repair for this connection.",
  consentExpired: "Your permission ran out: open repair to renew it.",
  historyNotReady: "The bank is still sending history. Sync again later.",
  changedDuringPagination:
    "The data changed while loading. Start again from the saved cursor.",
  rateLimited: "Too many requests. Wait, then sync again.",
  temporarilyDown: "The bank cannot be reached just now. Try again later.",
  refused:
    "The request was refused. Check the connection and its permissions; repeating it will not help.",
};

export type FailureKind = keyof typeof advice;

export const FAILURE_KINDS = Object.keys(advice) as FailureKind[];

/** Wait used when a provider rate limits without saying for how long. */
export const DEFAULT_RETRY_MS = 60_000;

/**
 * The only error a connector throws for a provider failure. An abort by the
 * caller is not one: it rejects with the signal's own reason.
 */
export class BankError extends Error {
  override readonly name = "BankError";
  readonly kind: FailureKind;
  /** Set for `rateLimited` only. */
  readonly retryAfterMs: number | null;
  /** The provider's own code, for logs. Never a token or a request body. */
  readonly providerCode: string | null;
  /**
   * The provider plainly refused, or was never reached, so nothing changed at
   * its end. False means nobody knows.
   */
  readonly noEffect: boolean;

  constructor(
    kind: FailureKind,
    options: {
      retryAfterMs?: number;
      providerCode?: string;
      noEffect?: boolean;
    } = {},
  ) {
    super(advice[kind]);
    this.kind = kind;
    const wait = options.retryAfterMs ?? DEFAULT_RETRY_MS;
    if (kind === "rateLimited" && (!Number.isSafeInteger(wait) || wait <= 0))
      throw new Error(`Invalid retry interval: ${wait}`);
    this.retryAfterMs = kind === "rateLimited" ? wait : null;
    this.providerCode = options.providerCode ?? null;
    this.noEffect = options.noEffect ?? false;
  }
}

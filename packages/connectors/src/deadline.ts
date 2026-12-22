import { BankError } from "./errors.ts";

export const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * Runs one provider call with a time limit. `work` gets a signal that fires on
 * the caller's abort or on the limit, and must pass it to every HTTP request.
 * A caller's abort rejects with the signal's reason; the limit with
 * `temporarilyDown`.
 */
export async function withDeadline<T>(
  signal: AbortSignal,
  work: (signal: AbortSignal) => Promise<T>,
  ms: number = DEFAULT_TIMEOUT_MS,
): Promise<T> {
  signal.throwIfAborted();
  const timer = new AbortController();
  const timeout = setTimeout(() => timer.abort(), ms);
  const stop = AbortSignal.any([signal, timer.signal]);
  const limit = (): Error =>
    signal.aborted
      ? (signal.reason as Error)
      : new BankError("temporarilyDown");
  let cancel = (): void => {};
  const aborted = new Promise<never>((_, reject) => {
    cancel = () => reject(limit());
    stop.addEventListener("abort", cancel, { once: true });
  });
  try {
    return await Promise.race([work(stop), aborted]);
  } catch (error) {
    // A request cancelled by the signal fails in its own words; keep ours.
    throw stop.aborted ? limit() : error;
  } finally {
    clearTimeout(timeout);
    stop.removeEventListener("abort", cancel);
  }
}

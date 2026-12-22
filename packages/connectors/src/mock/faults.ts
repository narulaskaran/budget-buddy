// What is wrong with the mock's connection at the moment.
import { BankError, type FailureKind } from "../errors.ts";

/** `sync` and `history` wait for the bank's history; `item` calls manage. */
export type CallKind = "sync" | "history" | "data" | "item";

export class Faults {
  current: FailureKind | null;

  constructor(current: FailureKind | null) {
    this.current = current;
  }

  /** Only the user signing in again ends these. */
  needsLogin(): boolean {
    return this.current === "loginNeeded" || this.current === "consentExpired";
  }

  /** Throws as the fault would for this kind of call. */
  check(call: CallKind): void {
    const fault = this.current;
    if (fault === null || fault === "changedDuringPagination") return;
    if (this.needsLogin() && call === "item") return;
    if (fault === "historyNotReady" && call !== "sync" && call !== "history")
      return;
    throw new BankError(fault);
  }

  repair(): void {
    if (this.needsLogin()) this.current = null;
  }

  recover(): void {
    if (!this.needsLogin()) this.current = null;
  }
}

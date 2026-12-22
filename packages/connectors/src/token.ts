import { inspect } from "node:util";

/**
 * A provider's access token. It prints as `[hidden]` in logs, errors and JSON;
 * only `reveal` gives the value, to send to the provider or to encrypt.
 */
export class AccessToken {
  readonly #value: string;

  constructor(value: string) {
    if (!value.trim()) throw new Error("Missing access token");
    this.#value = value;
  }

  reveal(): string {
    return this.#value;
  }

  toString(): string {
    return "[hidden]";
  }

  toJSON(): string {
    return "[hidden]";
  }

  [inspect.custom](): string {
    return "[hidden]";
  }
}

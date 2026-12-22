import { expect, test } from "vitest";
import { decodeLenient, redactSecrets } from "./log.ts";

test("lenient decoding then redacts a base64 secret in every encoding", () => {
  const secret = "ab/c+d=";
  const upper = encodeURIComponent(secret);
  const lower = upper.replace(/%[0-9A-F]{2}/g, (hex) => hex.toLowerCase());
  const partial = "ab%2Fc+d=";
  const doubled = encodeURIComponent(upper);
  for (const form of [secret, upper, lower, partial, doubled]) {
    expect(redactSecrets("failed " + form, [secret])).toBe("failed [redacted]");
    expect(redactSecrets("/api/v1/" + form, [secret])).toBe(
      "/api/v1/[redacted]",
    );
  }
  expect(decodeLenient(doubled)).toBe(secret);
});

test("redacts anything shaped like a Plaid token", () => {
  const text =
    "a access-production-1a2b-3c b public-sandbox-x_y c link-development-9";
  expect(redactSecrets(text, [])).toBe(
    "a [redacted] b [redacted] c [redacted]",
  );
});

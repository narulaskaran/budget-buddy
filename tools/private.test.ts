import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { test } from "node:test";
import { findPrivate, inFiles } from "./private.ts";

// Put together here so that this file has nothing to find.
const at = (name: string, host: string) => [name, host].join("@");

for (const [line, what] of [
  ["/home" + "/sam/notes", "a home folder"],
  ["/Users" + "/sam", "a home folder"],
  [at("sam", "mail.com"), "an email address"],
  [`Author: Sam <${at("sam.b+x", "post.co.uk")}>`, "an email address"],
  [at("sam", "mail.venmo.com"), "an email address"],
  [at("sam", "venmo.com.mail.net"), "an email address"],
  ["http://box.tail" + "1234.ts.net", "a tailnet name"],
  ["access-production-" + "0123abcd-0123-0123", "a bank token"],
  ["bb_" + "a1".repeat(20), "an agent token"],
  ["-----BEGIN " + "PRIVATE KEY-----", "a private key"],
])
  test(`finds ${what} in ${line!.length} letters`, () =>
    assert.equal(findPrivate(line!), what));

for (const line of [
  "someone@example.com",
  "1+sam@users.noreply.github.com",
  "Co-Authored-By: Claude Code <noreply@anthropic.com>",
  // Where Venmo's emails come from, for everyone.
  "Venmo <venmo@venmo.com>",
  "@types/node@24.1.0",
  "http://192.168.1.20:8420",
  "/home/node/app",
])
  test(`lets ${line} through`, () =>
    assert.equal(findPrivate(line), undefined));

test("words given on the command line are found in any case", () => {
  assert.equal(findPrivate("Runs on MyBox", ["mybox"]), "one of your words");
});

test("the repository has nothing private in it", () => {
  const { lines, found } = inFiles(
    fileURLToPath(new URL("..", import.meta.url)),
  );
  assert.ok(lines > 1000);
  assert.deepEqual(found, []);
});

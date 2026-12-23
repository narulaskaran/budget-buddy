import { inspect } from "node:util";
import { describe, expect, test } from "vitest";
import {
  gmail,
  signedByVenmo,
  signInAnswer,
  signInQuestion,
} from "../src/gmail.ts";
import { fakeGoogle, paid, SIGNED } from "./gmail/fake.ts";

const signal = new AbortController().signal;
const from = ["Venmo <venmo@venmo.com>"];

describe("whether Venmo signed an email", () => {
  test("its own signature, or a subdomain's, as Gmail found it", () => {
    for (const results of [
      SIGNED,
      "mx.google.com; dkim=pass header.d=email.venmo.com",
      "mx.google.com;\r\n       dkim=pass header.i=@venmo.com header.s=a;\r\n spf=fail",
      "mx.google.com; dkim=pass header.i=@sender.example; dkim=pass header.i=@venmo.com",
    ])
      expect(signedByVenmo({ from, results: [results] }), results).toBe(true);
    expect(
      signedByVenmo({ from: ["venmo@venmo.com"], results: [SIGNED] }),
    ).toBe(true);
  });

  test("nothing else will do", () => {
    for (const results of [
      [],
      ["mx.google.com; dkim=fail header.i=@venmo.com"],
      ["mx.google.com; dkim=pass header.i=@venmo.com.example"],
      ["mx.google.com; dkim=pass header.i=@notvenmo.com"],
      ["mx.google.com; spf=pass smtp.mailfrom=venmo@venmo.com"],
      ["mx.example.com; dkim=pass header.i=@venmo.com"],
      // Words inside a comment are the sender's to choose.
      ["mx.google.com; spf=pass (x; dkim=pass header.i=@venmo.com)"],
      ["mx.google.com; dkim=fail header.i=@venmo.com", SIGNED],
    ])
      expect(signedByVenmo({ from, results }), results.join()).toBe(false);
    for (const sender of [
      ["Venmo <venmo@venmo.example>"],
      ["venmo@venmo.com <someone@example.com>"],
      [...from, ...from],
      [],
    ])
      expect(
        signedByVenmo({ from: sender, results: [SIGNED] }),
        sender.join(),
      ).toBe(false);
  });
});

describe("signing in to Google", () => {
  test("asks to read email and nothing more, and uses the answer once", async () => {
    const google = fakeGoogle();
    const { url, state, verifier } = signInQuestion(google.client);
    const asked = new URL(url);
    expect(asked.origin).toBe("https://accounts.google.com");
    expect(asked.searchParams.get("scope")).toBe(
      "https://www.googleapis.com/auth/gmail.readonly",
    );
    expect(url).not.toContain(google.client.clientSecret);
    expect(url).not.toContain(verifier);
    const box = gmail({ fetch: google.fetch });
    const code = signInAnswer(google.agree(url), state);
    const keys = await box.finish(signal, google.client, { code, verifier });
    expect(await box.address(signal, keys.accessToken)).toBe("sam@example.com");
    await expect(
      box.finish(signal, google.client, { code, verifier }),
    ).rejects.toThrow("works once");
  });

  test("an address without a usable answer says what to do", () => {
    const answer = (address: string) => () => signInAnswer(address, "state-1");
    expect(answer("localhost")).toThrow("whole address");
    expect(answer("http://localhost/?error=access_denied")).toThrow(
      "not allowed",
    );
    expect(answer("http://localhost/?state=state-1")).toThrow("no answer");
    expect(answer("http://localhost/?state=other&code=a")).toThrow(
      "another sign-in",
    );
  });

  test("a wrong client, a box left unticked and a withdrawn key", async () => {
    const google = fakeGoogle();
    const box = gmail({ fetch: google.fetch });
    const finish = (client = google.client) => {
      const { url, state, verifier } = signInQuestion(client);
      const code = signInAnswer(google.agree(url), state);
      return box.finish(signal, client, { code, verifier });
    };
    await expect(
      finish({ ...google.client, clientSecret: "other" }),
    ).rejects.toThrow("client file");
    google.state.scope = "openid";
    await expect(finish()).rejects.toThrow("tick the box");
    google.state.scope = "https://www.googleapis.com/auth/gmail.readonly";
    const { refreshToken } = await finish();
    const access = { ...google.client, refreshToken };
    expect(await box.access(signal, access)).toMatch(/^access-example/);
    expect(await box.revoke(signal, refreshToken)).toBe(true);
    await expect(box.access(signal, access)).rejects.toMatchObject({
      signInAgain: true,
    });
    google.state.down = true;
    await expect(box.access(signal, access)).rejects.toMatchObject({
      signInAgain: false,
    });
  });

  test("a failed request does not carry its keys in the error", async () => {
    const box = gmail({
      fetch: () => Promise.reject(Error("secret-example refresh-example")),
    });
    const error = await box
      .access(signal, {
        clientId: "client-example",
        clientSecret: "secret-example",
        refreshToken: "refresh-example",
      })
      .catch((problem: unknown) => problem);
    expect(inspect(error)).not.toMatch(/secret-example|refresh-example/);
  });
});

test("an email that isn't signed comes without its text", async () => {
  const at = "2026-03-02T12:00:00Z";
  const google = fakeGoogle([
    paid("a1", at, "Alex Example", 12, "Dinner"),
    { ...paid("a2", at, "Alex Example", 9, "Taxi"), results: [] },
    paid("a3", at, "Alex Example", 5, "Tea"),
  ]);
  const box = gmail({ fetch: google.fetch });
  const { url, state, verifier } = signInQuestion(google.client);
  const { accessToken } = await box.finish(signal, google.client, {
    code: signInAnswer(google.agree(url), state),
    verifier,
  });
  expect(await box.list(signal, accessToken, Date.parse(at) - 1000)).toEqual([
    "a1",
    "a2",
    "a3",
  ]);
  const read = (id: string) => box.message(signal, accessToken, id);
  expect(await read("a1")).toMatchObject({
    signed: true,
    receivedAt: Date.parse(at),
    html: expect.stringContaining("Dinner"),
  });
  expect(await read("a2")).toMatchObject({ signed: false, html: "" });
  expect(await read("gone")).toBeNull();
});

test("signing out ends a wait at once", async () => {
  const stop = new AbortController();
  const box = gmail({
    fetch: () => Promise.resolve(new Response("{}", { status: 503 })),
  });
  const listing = box.list(stop.signal, "access-example", 0);
  setTimeout(() => stop.abort(), 20);
  await expect(listing).rejects.toThrow(/abort/i);
});

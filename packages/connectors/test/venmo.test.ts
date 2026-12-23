// Made-up people and payments, in the markup Venmo sends.
import { describe, expect, test } from "vitest";
import { readVenmo } from "../src/venmo.ts";
import { payment } from "./gmail/fake.ts";

describe("reading a Venmo email", () => {
  test("a payment made from the bank", () => {
    expect(
      readVenmo(
        "You paid Sam Example $7.00",
        payment({
          title: "You paid Sam Example",
          fields: {
            Date: "Mar 08, 2026",
            Status: "Completed",
            "Transaction ID": "1234567890",
            "Payment Method": "EXAMPLE BANK, N.A. account ending in 0000",
          },
        }),
      ),
    ).toEqual({
      kind: "paid",
      person: "Sam Example",
      amountCents: 700,
      note: "Pizza",
      paymentId: "1234567890",
      from: "bank",
    });
  });

  test("the hidden preview can say the opposite, and isn't believed", () => {
    expect(
      readVenmo(
        "Sam Example paid $1,250.75 to your Venmo account.",
        payment({
          preview: "You paid Sam Example $1250.75",
          title: "Sam Example paid you",
          dollars: "1,250",
          cents: "75",
          fields: { "Transaction ID": "AB12" },
        }),
      ),
    ).toMatchObject({ kind: "received", amountCents: 125075, from: "balance" });
    expect(
      readVenmo(
        "You paid Sam Example $3.67",
        payment({
          preview: "Sam example paid you $3.67",
          title: "You paid Sam Example",
          dollars: "3",
          cents: "67",
          fields: { "Payment Method": "Venmo balance" },
        }),
      ),
    ).toMatchObject({ kind: "paid", amountCents: 367, from: "balance" });
  });

  test("notes and names keep their marks and emoji", () => {
    expect(
      readVenmo(
        "",
        payment({
          title: "You paid Pat O&#39;Example",
          note: "Sam&#39;s   party &amp; cake &#x1F389; 🥟",
        }),
      ),
    ).toMatchObject({
      person: "Pat O'Example",
      note: "Sam's party & cake 🎉 🥟",
    });
    expect(
      readVenmo("", payment({ title: "You paid Pat", note: "" })),
    ).toMatchObject({ note: "" });
  });

  test("a transfer to the bank, and a payment that came back", () => {
    expect(
      readVenmo(
        "Your Venmo Standard transfer has been initiated",
        `<html><body><td>Standard transfer initiated<h3>Transfer Amount</h3> <p>$1935.00</p><h3>Transfer transaction ID</h3><p>20900000000</p></td></body></html>`,
      ),
    ).toEqual({
      kind: "cash-out",
      amountCents: 193500,
      paymentId: "20900000000",
    });
    expect(
      readVenmo("[Venmo] $10.00 is being returned to you", "<p>Reversed</p>"),
    ).toEqual({ kind: "returned", amountCents: 1000 });
  });

  test("a payment still pending, which the bank goes on to take", () => {
    expect(
      readVenmo(
        "You paid Sam $7.00",
        payment({
          title: "You paid Sam",
          fields: {
            Status: "Pending",
            "Payment Method": "EXAMPLE BANK account ending in 0000",
          },
        }),
      ),
    ).toMatchObject({ kind: "paid", person: "Sam", from: "bank" });
  });

  test("anything that isn't money moving is passed over", () => {
    for (const [subject, title] of [
      ["Sam Example requests $7.00", "Sam Example requests"],
      ["You requested $7.00", "You requested a payment from Sam Example"],
      ["You scheduled a payment request", "You scheduled a request to Sam"],
      ["", "You paid Sam paid you"],
    ])
      expect(readVenmo(subject!, payment({ title: title! })), title).toBeNull();
    expect(readVenmo("Your March history", "<p>View history</p>")).toBeNull();
    for (const [title, status] of [
      ["You paid Sam", "Failed"],
      ["You paid Sam", "Declined"],
      ["Sam paid you", "Pending"],
    ])
      expect(
        readVenmo("", payment({ title: title!, fields: { Status: status! } })),
        status,
      ).toBeNull();
    expect(
      readVenmo("", payment({ title: "You paid Sam", dollars: "many" })),
    ).toBeNull();
  });
});

// What a Venmo email says happened. Only the part a person sees is read: the
// hidden preview line often says who paid whom the wrong way round.

export type VenmoEmail =
  | {
      kind: "paid" | "received";
      person: string;
      amountCents: number;
      note: string;
      /** Venmo's own id for the payment. */
      paymentId: string | null;
      /** What a payment was made with. Money received goes to the balance. */
      from: "bank" | "balance";
    }
  /** The balance sent to the bank, which shows it days later as one line. */
  | { kind: "cash-out"; amountCents: number; paymentId: string | null }
  /** A payment that came back. */
  | { kind: "returned"; amountCents: number };

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};
const decode = (text: string) =>
  text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (!name.startsWith("#")) return ENTITIES[name.toLowerCase()] ?? whole;
    const code = /^#x/i.test(name)
      ? parseInt(name.slice(2), 16)
      : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
const plain = (html: string) =>
  decode(html.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();

/** "$1,900.00", however the parts are spaced, in cents. */
function cents(text: string): number | null {
  const found = /^\$([\d,]+)\.(\d\d)$/.exec(text.replace(/\s+/g, ""));
  if (!found) return null;
  const value = Number(found[1]!.replaceAll(",", "") + found[2]!);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** The text of the first element with this class that holds no such element. */
function classed(html: string, tag: string, name: string): string | null {
  const found = new RegExp(
    `<${tag}\\b[^>]*class="(?:[^"]*\\s)?${name}(?:\\s[^"]*)?"[^>]*>([\\s\\S]*?)</${tag}>`,
    "i",
  ).exec(html);
  return found && plain(found[1]!);
}

/** The value under a heading such as "Payment Method". */
function under(html: string, heading: string): string | null {
  const found = new RegExp(
    `<h[1-6]\\b[^>]*>\\s*${heading}\\s*</h[1-6]>\\s*<(p|div)\\b[^>]*>([\\s\\S]*?)</\\1>`,
    "i",
  ).exec(html);
  return found ? plain(found[2]!) || null : null;
}

/** Null for what isn't money moving: requests, schedules, statements, friends. */
export function readVenmo(subject: string, html: string): VenmoEmail | null {
  const body = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(head|style|script)\b[\s\S]*?<\/\1>/gi, "")
    .replace(
      /<span\b[^>]*class="[^"]*preheader[^"]*"[^>]*>[\s\S]*?<\/span>/i,
      "",
    );

  if (/\btransfer has been initiated$/i.test(subject.trim())) {
    const text = plain(body);
    const amount = /Transfer Amount\s*(\$\s*[\d,]+\s*\.\s*\d\d)/i.exec(text);
    const amountCents = amount && cents(amount[1]!);
    return amountCents
      ? {
          kind: "cash-out",
          amountCents,
          paymentId: /Transfer transaction ID\s*(\w+)/i.exec(text)?.[1] ?? null,
        }
      : null;
  }
  const back = /(\$[\d,]+\.\d\d) is being returned to you/i.exec(subject);
  if (back) {
    const amountCents = cents(back[1]!);
    return amountCents ? { kind: "returned", amountCents } : null;
  }

  const title = classed(body, "p", "title");
  const paid = title && /^You paid (.+)$/.exec(title);
  const received = title && /^(.+) paid you$/.exec(title);
  // The figure is drawn in pieces, up to the note or button after it.
  const figure = /class="amount-container"[^>]*>([\s\S]*?)<(?:p|a|h\d)\b/i.exec(
    body,
  );
  const amountCents = figure && cents(plain(figure[1]!));
  // Two people can't both be right: a title that reads both ways says nothing.
  if (!amountCents || !!paid === !!received) return null;
  const status = under(body, "Status");
  // The bank still takes a pending payment, and no second email follows.
  if (status && !(paid ? /^(complete|pending)/i : /^complete/i).test(status))
    return null;
  const method = under(body, "Payment Method");
  return {
    kind: paid ? "paid" : "received",
    person: (paid ?? received)![1]!,
    amountCents,
    note: classed(body, "p", "transaction-note") ?? "",
    paymentId: under(body, "Transaction ID"),
    from:
      received || /^venmo balance$/i.test(method ?? "") ? "balance" : "bank",
  };
}

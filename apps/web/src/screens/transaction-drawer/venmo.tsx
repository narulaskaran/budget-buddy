// Which Venmo payment a bank line is: what is known, or the question.
import type { LinePayment } from "@budget-buddy/api-client";
import { MoneyAmount } from "@/components/money-amount";
import { Button } from "@/components/ui/button";
import { shortDate } from "@/lib/date";
import { formatMoney } from "@/lib/money";
import { meta } from "../shared";

type Known = NonNullable<LinePayment>;
type Payment = NonNullable<Known["payment"]>;

const title = (p: Payment) =>
  p.kind === "cash-out"
    ? "Sent from Venmo to your bank"
    : p.kind === "paid"
      ? `You paid ${p.person ?? "someone"}`
      : `${p.person ?? "Someone"} paid you`;
const about = (p: Payment) =>
  [p.note && `“${p.note}”`, shortDate(p.date)].filter(Boolean).join(" · ");

function One({ payment }: { payment: Payment }) {
  return (
    <span className="min-w-0 text-left">
      <span className="block font-medium break-words">{title(payment)}</span>
      <span className={meta + " block break-words"}>{about(payment)}</span>
    </span>
  );
}

export function Venmo({
  venmo,
  onChoose,
  onOpen,
}: {
  venmo: Known;
  onChoose: (paymentId: string | null) => void;
  onOpen: (transactionId: string) => void;
}) {
  const { payment, parts, exact, choices, declined } = venmo;
  if (!payment)
    return choices.length ? (
      <section
        aria-label="Venmo payment"
        className="grid gap-2 rounded-panel bg-accent-wash p-3"
      >
        <p className="font-medium">
          {declined
            ? "You said this is none of these Venmo payments."
            : "Which Venmo payment is this?"}
        </p>
        {choices.map((choice) => (
          <Button
            key={choice.id}
            className="h-auto justify-start py-2"
            onClick={() => onChoose(choice.id)}
          >
            <One payment={choice} />
          </Button>
        ))}
        {!declined && (
          <Button variant="quiet" onClick={() => onChoose(null)}>
            None of these
          </Button>
        )}
      </section>
    ) : null;
  return (
    <section
      aria-label="Venmo payment"
      className="grid gap-2 rounded-panel bg-sunken p-3"
    >
      <div className="flex items-start justify-between gap-3">
        <span className="min-w-0 text-left">
          <span className="block font-medium">
            {payment.kind === "cash-out"
              ? "Sent from Venmo to your bank"
              : "Sent from your bank to Venmo"}
          </span>
          <span className={meta + " block"}>{shortDate(payment.date)}</span>
        </span>
        <Button
          size="sm"
          variant="quiet"
          className="shrink-0"
          onClick={() => onChoose(null)}
        >
          Not this one
        </Button>
      </div>
      {parts.length > 0 && (
        <>
          <p className={meta}>
            {payment.kind === "paid"
              ? "It paid for:"
              : exact
                ? "It is made of:"
                : `Since the transfer before it. These don’t add up to ${formatMoney(payment.amountCents)}, so some of it is older or stayed in Venmo.`}
          </p>
          <ul className="grid gap-1">
            {parts.map((part) => (
              <li key={part.id}>
                <Button
                  className="h-auto w-full justify-between gap-3 py-2"
                  disabled={!part.transactionId}
                  onClick={() =>
                    part.transactionId && onOpen(part.transactionId)
                  }
                >
                  <One payment={part} />
                  <MoneyAmount
                    cents={
                      part.kind === "paid"
                        ? -part.amountCents
                        : part.amountCents
                    }
                    kind="flow"
                  />
                </Button>
              </li>
            ))}
          </ul>
          <p className={meta}>
            Each payment is its own transaction and counts by itself. This line
            only moves the money.
          </p>
        </>
      )}
    </section>
  );
}

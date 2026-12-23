// Which Venmo payment a bank line is: what is known, or the question.
import type { LinePayment } from "@budget-buddy/api-client";
import { MoneyAmount } from "@/components/money-amount";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/field";
import { shortDate } from "@/lib/date";
import { formatMoney } from "@/lib/money";
import type { Category } from "@/types";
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
  categories,
  onChoose,
  onFile,
}: {
  venmo: Known;
  categories: Category[];
  onChoose: (paymentId: string | null) => void;
  onFile: (paymentId: string, categoryId: string) => void;
}) {
  const { payment, parts, exact, filed, choices, declined } = venmo;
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
        <One payment={payment} />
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
            {exact
              ? "It is made of:"
              : `Since the transfer before it. These don’t add up to ${formatMoney(payment.amountCents)}, so some of it is older or stayed in Venmo.${filed ? " That part is left out of totals." : ""}`}
          </p>
          <ul className="divide-y divide-line">
            {parts.map((part) => (
              <li key={part.id} className="grid gap-2 py-2">
                <div className="flex items-center justify-between gap-3">
                  <One payment={part} />
                  <MoneyAmount
                    cents={
                      part.kind === "paid"
                        ? -part.amountCents
                        : part.amountCents
                    }
                    kind="flow"
                  />
                </div>
                {filed && (
                  <Select
                    label={`Category of ${[title(part), part.note].filter(Boolean).join(", ")}`}
                    hideLabel
                    value={part.categoryId ?? ""}
                    options={[
                      ...(part.categoryId
                        ? []
                        : [{ value: "", label: "Choose a category" }]),
                      ...categories.map((c) => ({
                        value: c.id,
                        label: c.name,
                      })),
                    ]}
                    onChange={(value) => value && onFile(part.id, value)}
                  />
                )}
              </li>
            ))}
          </ul>
          {filed && (
            <p className={meta}>
              Each one counts on its own day. A category you pick also goes to
              other payments with the same note.
            </p>
          )}
        </>
      )}
    </section>
  );
}

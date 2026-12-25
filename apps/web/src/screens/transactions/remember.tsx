// The offer to answer the next transfers like this one the same way.
import { Checkbox } from "@/components/ui/field";
import { transferWords } from "@/lib/question";
import type { Txn } from "@/types";

/** Unticked, because a vague name like "ACH credit" can cover many payers. */
export function Remember({
  txn,
  checked,
  onChange,
}: {
  txn: Pick<Txn, "merchant" | "amountCents" | "account">;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  // A rule needs a name to go by.
  if (!txn.merchant.trim()) return null;
  return (
    <div className="text-small" data-slot="remember">
      <Checkbox
        checked={checked}
        onChange={onChange}
        label={
          <>
            Do the same next time
            <span className="block break-words text-ink-3">
              {transferWords(txn.amountCents).like} “{txn.merchant}” on{" "}
              {txn.account}
            </span>
          </>
        }
      />
    </div>
  );
}

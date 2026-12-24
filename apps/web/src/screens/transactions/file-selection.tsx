// Filing several transactions at once. They count as one thing afterwards, so
// the type comes first and says what it changes.
import { useState, type RefObject } from "react";
import { CategoryChoices } from "@/components/category-picker";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { noCategory, typeNames, typeOf, typeOptions } from "@/lib/txn-type";
import type { Category, Txn, TxnType } from "@/types";

const many = (n: number) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? "transaction" : "transactions"}`;

export function FileSelection({
  rows,
  count,
  categories,
  disabled,
  input,
  onFile,
}: {
  /** Those selected that are loaded. */
  rows: Txn[];
  /** How many are selected, loaded or not. */
  count: number;
  categories: Category[];
  disabled: boolean;
  input: RefObject<HTMLInputElement | null>;
  /** `type` is given when some of them may not count as that yet. */
  onFile: (categoryId: string | undefined, type?: TxnType) => void;
}) {
  const types = new Set(rows.map(typeOf));
  const [shared] = types;
  // Rows that were not loaded may be anything.
  const alike = types.size === 1 && rows.length >= count ? shared : undefined;
  const [chosen, choose] = useState<TxnType>();
  const type = chosen ?? alike;
  const change = type && type !== alike ? type : undefined;
  return (
    <>
      <div className="grid gap-1">
        <span aria-hidden="true" className="text-small font-medium text-ink-2">
          Type
        </span>
        <SegmentedControl<TxnType | "">
          label="Type"
          value={type ?? ""}
          options={typeOptions}
          onChange={(next) => next && choose(next)}
          className="flex"
        />
      </div>
      <p className="text-ink-2" aria-live="polite">
        {!type
          ? `These ${many(count)} may not all count as the same thing. Pick what they should all be.`
          : change
            ? `${many(count)} will count as ${typeNames[type]}, which can change your totals.`
            : `${many(count)} will be filed under the category you pick.`}
      </p>
      {type && !disabled && (
        <CategoryChoices
          key={type}
          className="rounded-control border border-line"
          input={input}
          categories={categories}
          type={type}
          onPick={(c) => onFile(c.id, change)}
          none={
            // A transfer needs none, and changing the type is reason enough.
            change === "transfer"
              ? {
                  label: noCategory(type),
                  onPick: () => onFile(undefined, change),
                }
              : undefined
          }
        />
      )}
    </>
  );
}

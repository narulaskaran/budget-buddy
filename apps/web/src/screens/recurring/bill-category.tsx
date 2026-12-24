// The category of a bill or a scheduled charge.
import { CategoryField } from "@/components/category-picker";
import type { Category } from "@/types";

/**
 * Offers what the money is likely for. A bill has no type of its own to keep
 * to, so the rest can be picked as well: money coming in may be somebody paying
 * back their part of a bill, and money going out may be moved to savings.
 */
export function BillCategory({
  income,
  categories,
  value,
  onChange,
}: {
  /** Money coming in. */
  income: boolean;
  categories: Category[];
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  return (
    <CategoryField
      label="Category"
      category={categories.find((c) => c.id === value) ?? null}
      placeholder="Uncategorized"
      categories={
        income ? categories.filter((c) => c.type !== "transfer") : categories
      }
      type={income ? "income" : "regular"}
      rest={income ? "shown" : "behind"}
      onPick={(c) => onChange(c.id)}
      none={{ label: "Uncategorized", onPick: () => onChange(null) }}
    />
  );
}

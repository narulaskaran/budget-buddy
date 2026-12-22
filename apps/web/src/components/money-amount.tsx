import { cn } from "@/lib/utils";
import {
  moneyParts,
  spokenMoney,
  UNKNOWN,
  type CentsDisplay,
  type MoneyKind,
} from "@/lib/money";

const sizes = {
  inherit: "",
  row: "text-body font-semibold",
  small: "text-small font-medium",
  figure: "text-figure",
  large: "text-figure-lg",
  headline: "font-serif text-[clamp(3rem,7vw,5rem)] leading-none font-[420]",
  hero: "text-hero",
};

export interface MoneyAmountProps {
  /** Integer cents; negative is money out. null is unknown, never zero. */
  cents: number | null;
  kind?: MoneyKind;
  display?: CentsDisplay;
  size?: keyof typeof sizes;
  /** Ledger inflows are green unless this says otherwise (transfers). */
  neutral?: boolean;
  className?: string;
}

export function MoneyAmount({
  cents,
  kind = "balance",
  size = "inherit",
  display = size === "headline" ||
  size === "large" ||
  size === "hero" ||
  size === "figure"
    ? "auto"
    : "always",
  neutral,
  className,
}: MoneyAmountProps) {
  const classes = cn(
    "tabular relative inline-block whitespace-nowrap",
    sizes[size],
    className,
  );
  if (cents === null)
    return (
      <span data-money className={cn(classes, "text-ink-3")}>
        <span aria-hidden="true">{UNKNOWN}</span>
        <span className="sr-only">unknown amount</span>
      </span>
    );
  const { sign, dollars, fraction } = moneyParts(cents, kind, display);
  const headline = size === "headline" || size === "large" || size === "hero";
  const figure = (
    <>
      {sign}
      <span
        className={cn(
          headline &&
            "mr-[0.06em] align-[0.42em] text-[0.56em] leading-none text-ink-3",
        )}
      >
        $
      </span>
      {dollars}
      {fraction && (
        <span className={cn(headline && "text-[0.55em] text-ink-2")}>
          .{fraction}
        </span>
      )}
    </>
  );
  return (
    <span
      data-money
      className={cn(
        classes,
        kind === "flow" && cents > 0 && !neutral && "text-good",
      )}
    >
      {/* Symbols read badly aloud, so the sign is spoken in words. */}
      <span aria-hidden="true">{figure}</span>
      <span className="sr-only">{spokenMoney(cents, kind)}</span>
    </span>
  );
}

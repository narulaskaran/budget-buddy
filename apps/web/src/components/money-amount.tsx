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
  headline:
    "text-[clamp(2.25rem,1.9rem+1.4vw,2.75rem)] leading-[1.1] font-semibold tracking-[-0.03em]",
  hero: "text-hero",
};

const HERO_EMS = 4.4;

/**
 * The largest that fits its column: a figure's widths in ems, against the
 * nearest `@container`, or the window without one.
 */
function heroSize(sign: string, dollars: string, fraction?: string) {
  const commas = dollars.split(",").length - 1;
  const wide =
    0.5 +
    (sign ? 0.6 : 0) +
    (dollars.length - commas) * 0.6 +
    commas * 0.29 +
    (fraction ? 1.15 : 0);
  // Up to the thousands they are all one size.
  const ems = Math.max(HERO_EMS, wide);
  return `min(var(--text-hero), ${(100 / ems).toFixed(1)}cqi)`;
}

export interface MoneyAmountProps {
  /** Integer cents; negative is money out. null is unknown, never zero. */
  cents: number | null;
  kind?: MoneyKind;
  display?: CentsDisplay;
  size?: keyof typeof sizes;
  /** Ledger inflows are green unless this says otherwise (transfers). */
  neutral?: boolean;
  /** Read out as moved in or out, not as received or spent. */
  transfer?: boolean;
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
  transfer,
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
      <span className={cn(headline && "mr-[0.05em] text-[0.75em] text-ink-2")}>
        $
      </span>
      {dollars}
      {fraction && (
        <span className={cn(headline && "text-[0.75em] text-ink-2")}>
          .{fraction}
        </span>
      )}
    </>
  );
  return (
    <span
      data-money
      style={
        size === "hero"
          ? { fontSize: heroSize(sign, dollars, fraction) }
          : undefined
      }
      className={cn(
        classes,
        kind === "flow" && cents > 0 && !neutral && "text-good",
      )}
    >
      {/* Symbols read badly aloud, so the sign is spoken in words. */}
      <span aria-hidden="true">{figure}</span>
      <span className="sr-only">{spokenMoney(cents, kind, transfer)}</span>
    </span>
  );
}

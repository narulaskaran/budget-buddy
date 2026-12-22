import { ArrowDownIcon, ArrowUpIcon } from "@/components/icons";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { MoneyAmount } from "./money-amount.tsx";
import { Sparkline } from "./sparkline.tsx";

/**
 * A named figure with its change. For a few numbers that matter, side by side
 * with rules between them; not a wall of tiles.
 */
// A change always says what it is a change from.
type Change =
  | {
      deltaCents: number;
      /** "February", for "$40 more than February". */
      versus: string;
    }
  | { deltaCents?: undefined; versus?: undefined };

export function Kpi({
  label,
  cents,
  deltaCents,
  versus,
  upIsGood = true,
  trend,
  className,
}: {
  label: string;
  cents: number | null;
  upIsGood?: boolean;
  trend?: number[];
  className?: string;
} & Change) {
  const up = (deltaCents ?? 0) > 0;
  const flat = deltaCents === 0;
  const good = up === upIsGood;
  const Arrow = up ? ArrowUpIcon : ArrowDownIcon;
  return (
    <div
      className={cn(
        "flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2",
        className,
      )}
    >
      <div className="min-w-min flex-1">
        <p className="text-small text-ink-3">{label}</p>
        <MoneyAmount cents={cents} size="figure" />
        {deltaCents !== undefined && (
          <p
            className={cn(
              "flex items-center gap-1 text-small",
              flat ? "text-ink-3" : good ? "text-good" : "text-warn",
            )}
          >
            {!flat && <Arrow width="14" height="14" strokeWidth="2.2" />}
            <span className="tabular">
              {flat
                ? `Same as ${versus}`
                : `${formatMoney(Math.abs(deltaCents), "balance", "auto")} ${up ? "more" : "less"} than ${versus}`}
            </span>
          </p>
        )}
      </div>
      {trend && (
        <Sparkline
          values={trend}
          label={`${label}, last ${trend.length} months: ${trend.map((v) => formatMoney(v, "balance", "auto")).join(", ")}`}
          className="shrink-0 self-end"
        />
      )}
    </div>
  );
}

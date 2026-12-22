import { MoneyAmount } from "./money-amount.tsx";
import { Panel } from "./ui/panel.tsx";
import { Skeleton } from "./ui/skeleton.tsx";

/** Money in against money out, as two bars on one scale and what is left. */
export function MonthFlow({
  inCents,
  outCents,
}: {
  inCents: number;
  outCents: number;
}) {
  const most = Math.max(inCents, outCents, 1);
  const rows = [
    { label: "In", cents: inCents, fill: "bg-chart-1" },
    { label: "Out", cents: outCents, fill: "bg-chart-2" },
  ];
  return (
    <Panel className="p-4 md:p-5">
      <dl className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2">
        {rows.map((row) => (
          <div key={row.label} className="contents">
            <dt className="text-small text-ink-3">{row.label}</dt>
            <dd aria-hidden="true" className="h-2.5">
              <span
                data-mark="fill"
                className={`grow-x block h-full min-w-0.5 rounded-full ${row.fill}`}
                style={{ width: `${Math.max(0, (row.cents / most) * 100)}%` }}
              />
            </dd>
            <dd className="text-right">
              <MoneyAmount cents={row.cents} size="row" />
            </dd>
          </div>
        ))}
        <div className="col-span-3 mt-1 flex items-baseline justify-between border-t border-line-strong pt-3">
          <dt className="font-medium">Net so far</dt>
          <dd>
            <MoneyAmount
              cents={inCents - outCents}
              kind="delta"
              size="figure"
            />
          </dd>
        </div>
      </dl>
    </Panel>
  );
}

export function MonthFlowSkeleton() {
  return (
    <Panel className="h-[8.8125rem] p-4 md:h-[9.3125rem] md:p-5">
      <Skeleton className="mb-3 h-3.5 w-full" />
      <Skeleton className="mb-6 h-3.5 w-2/3" />
      <Skeleton className="h-6 w-full" />
    </Panel>
  );
}

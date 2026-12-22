import {
  SankeyChart,
  type FlowNode,
  type FlowLink,
} from "@/charts/sankey-chart";
import { InOutChart, type InOut } from "@/charts/bar-chart";
import { TrendChart, type TrendSeries } from "@/charts/trend-chart";
import { DateRangePicker } from "@/components/date-range";
import { MoneyAmount } from "@/components/money-amount";
import { Button } from "@/components/ui/button";
import { Panel, Section } from "@/components/ui/panel";
import { Switch, Checkbox } from "@/components/ui/field";
import { PageHeader } from "@/shell/page-header";
import { usePhone } from "@/lib/use-media";
import type { DateRange } from "@/lib/range";
import { Content, type Status, row, meta, Figure } from "../shared";
export type Options = {
  range: DateRange;
  budget: boolean;
  excluded: boolean;
  chosen: string[];
};
export type CashProps = Status & {
  today: string;
  options: Options;
  onChange: (o: Options) => void;
  net: number;
  delta: number;
  income: number;
  spent: number;
  nodes: FlowNode[];
  links: FlowLink[];
  months: InOut[];
  series: TrendSeries[];
  onPick: (name: string, link?: FlowLink) => void;
  onReset: () => void;
};
export function CashFlow(p: CashProps) {
  const o = p.options;
  const phone = usePhone();
  return (
    <>
      <PageHeader
        title="Cash flow"
        actions={
          <DateRangePicker
            today={p.today}
            value={o.range}
            onChange={(range) => p.onChange({ ...o, range })}
          />
        }
      />
      <Content
        {...p}
        empty="No money moved in this period"
        action={<Button onClick={p.onReset}>Reset dates</Button>}
      >
        <div className="grid min-w-0 gap-8">
          <div className="flex flex-wrap items-center gap-x-12 gap-y-4">
            <div>
              <p className={meta}>
                {p.net < 0 ? "Shortfall" : "Left after spending"}
              </p>
              <MoneyAmount
                size="large"
                className={
                  Math.abs(p.net) < 10000000
                    ? "text-[clamp(3rem,7vw,5rem)]"
                    : undefined
                }
                cents={p.net}
              />
              <p className={meta}>
                <MoneyAmount kind="delta" cents={p.delta} /> vs previous period
              </p>
            </div>
            <Figure label="Income" cents={p.income} />
            <Figure label="Spending" cents={p.spent} />
          </div>
          <Panel className="min-w-0 p-4 md:p-6">
            <Section
              title="Where it went"
              aside="Choose a flow to see transactions"
            >
              {!phone && (
                <SankeyChart
                  nodes={p.nodes}
                  links={p.links}
                  summary="Income divided between spending and what’s left"
                  onPick={p.onPick}
                  height={280}
                />
              )}
              <details open={phone}>
                <summary className="min-h-11 cursor-pointer py-3 text-small text-info">
                  Flows by amount
                </summary>
                {p.links.map((l) => (
                  <button
                    className={
                      row +
                      " min-h-12 w-full border-t border-line py-2 text-left"
                    }
                    key={l.from + "-" + l.to}
                    onClick={() => p.onPick(l.to, l)}
                  >
                    <span className="min-w-0 break-words">
                      {l.from} → {l.to}
                    </span>
                    <MoneyAmount cents={l.cents} size="row" />
                  </button>
                ))}
              </details>
            </Section>
          </Panel>
          <div className="grid gap-6 lg:grid-cols-2">
            <Switch
              label="Use budget dates"
              hint="Place spread amounts in their planned months instead of the payment month."
              checked={o.budget}
              onChange={(budget) => p.onChange({ ...o, budget })}
            />
            <Switch
              label="Include excluded items"
              hint="Count transactions you normally leave out."
              checked={o.excluded}
              onChange={(excluded) => p.onChange({ ...o, excluded })}
            />
          </div>
          <div className="grid gap-6 xl:grid-cols-2">
            <Section title="Income and spending">
              <InOutChart months={p.months} />
            </Section>
            <Section title="Category trends">
              <TrendChart
                months={p.months.map((m) => m.month)}
                series={p.series.filter((s) => o.chosen.includes(s.name))}
                summary="Monthly spending by category"
              />
              <div className="flex flex-wrap gap-4">
                {p.series.map((s) => (
                  <Checkbox
                    key={s.name}
                    label={s.name}
                    checked={o.chosen.includes(s.name)}
                    onChange={(v) =>
                      p.onChange({
                        ...o,
                        chosen: v
                          ? [...o.chosen, s.name]
                          : o.chosen.filter((n) => n !== s.name),
                      })
                    }
                  />
                ))}
              </div>
            </Section>
          </div>
        </div>
      </Content>
    </>
  );
}

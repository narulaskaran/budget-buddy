// Every component in every state. Not in the main navigation; reviewers and
// builders come here first.
import { Link, useRouter } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { BackupWarning } from "@/components/backup-warning";
import { ActivityView } from "@/components/activity";
import { AgentsView } from "@/components/agents";
import { WebhookView } from "@/components/webhook";
import { BackupsView } from "@/components/backups";
import { InOutChart } from "@/charts/bar-chart";
import { DonutChart } from "@/charts/donut-chart";
import { PaceChart } from "@/charts/pace-chart";
import { SankeyChart } from "@/charts/sankey-chart";
import { TrendChart } from "@/charts/trend-chart";
import { BudgetBar, BudgetBarSkeleton } from "@/components/budget-bar";
import { CategoryChip, CategoryMark } from "@/components/category";
import { DataTable } from "@/components/data-table";
import { DateRangePicker } from "@/components/date-range";
import { FilterBar, type Filter } from "@/components/filter-bar";
import { FreeToSpend } from "@/components/free-to-spend";
import { Statement } from "@/components/statement";
import { CheckIcon, MoreIcon, PlusIcon, SearchIcon } from "@/components/icons";
import { Kpi } from "@/components/kpi";
import { MoneyAmount } from "@/components/money-amount";
import { Sparkline } from "@/components/sparkline";
import { Tag } from "@/components/tag";
import {
  TransactionRow,
  TransactionRowSkeleton,
} from "@/components/transaction-row";
import { TransactionList } from "@/components/transaction-list";
import { Button, buttonClass, IconButton } from "@/components/ui/button";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { Drawer } from "@/components/ui/drawer";
import {
  Checkbox,
  MoneyField,
  Select,
  Switch,
  TextField,
} from "@/components/ui/field";
import { KeyHints } from "@/components/ui/kbd";
import { Menu, MenuItem } from "@/components/ui/menu";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Panel } from "@/components/ui/panel";
import { Popover } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { lazyPart } from "@/components/ui/lazy-part";
import { notify, notifyLoadFailure } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";
import { CategoryField } from "@/components/category-picker";
import { ReviewList } from "@/components/review-list";
import type { DateRange } from "@/lib/range";
import {
  allCategories,
  categories,
  DAYS_IN_MONTH,
  inOut,
  MONTH,
  monthFigures,
  months,
  TODAY,
  transactions,
  trends,
} from "@/sample/data";
import { TransactionsArt } from "@/shell/art";
import { sampleActivity, sampleLeft } from "@/sample/activity";
import { sampleAgents } from "@/sample/agents";
import { sampleBackups, sampleBackupsNow } from "@/sample/backups";
import { PageHeader } from "@/shell/page-header";
import { setTheme, useThemeChoice } from "@/theme/theme";
import type { Category, Txn } from "@/types";

const Palette = lazyPart(() => import("@/components/command-palette"));

const by = (id: string) => transactions.find((t) => t.id === id)!;
/** The sample month, newest first, as a ledger reads. */
const ledger = [...transactions].reverse();
const long =
  "Marigold & Sons Specialty Hardware, Garden Supply and Seasonal Emporium";

const rows: { state: string; txn: Txn }[] = [
  { state: "Normal", txn: by("dinner") },
  { state: "Pending", txn: by("shop-2") },
  { state: "Needs review", txn: by("coffee") },
  { state: "Refund", txn: by("refund") },
  { state: "Income", txn: by("pay") },
  { state: "Transfer", txn: { ...by("roommate"), needsReview: false } },
  {
    state: "Excluded",
    txn: { ...by("cinema"), id: "excluded", excluded: true },
  },
  {
    state: "Split",
    txn: {
      ...by("shop-1"),
      id: "split",
      splits: [
        { category: categories.groceries, amountCents: -6140 },
        { category: categories.fun, amountCents: -2500 },
      ],
    },
  },
  { state: "Recurring", txn: by("rent") },
  {
    state: "Long name, large amount",
    txn: {
      ...by("dinner"),
      id: "long",
      merchant: long,
      amountCents: -1234567890,
      category: {
        id: "long",
        name: "Home improvement and seasonal gardening supplies",
        emoji: "🪴",
        color: 8,
        type: "regular",
      },
      pending: true,
      needsReview: true,
    },
  },
];

const bars = [
  {
    label: "On track",
    category: categories.dining,
    budget: 45000,
    spent: 9000,
  },
  {
    label: "Running ahead",
    category: categories.groceries,
    budget: 30000,
    spent: 12140,
  },
  {
    label: "Near",
    category: categories.transport,
    budget: 10000,
    spent: 8800,
  },
  { label: "Over", category: categories.fun, budget: 5000, spent: 5800 },
  {
    label: "Rolled over",
    category: categories.dining,
    budget: 45000,
    spent: 21000,
    rollover: 8000,
  },
  {
    label: "Overspent last month",
    category: categories.utilities,
    budget: 16000,
    spent: 4000,
    rollover: -2500,
  },
  {
    label: "No budget",
    category: categories.subscriptions,
    budget: null,
    spent: 5400,
  },
];

const holdings = [
  { id: "1", name: "Total market index fund", units: 41.2, value: 1184250 },
  { id: "2", name: "International index fund", units: 18.75, value: 402300 },
  { id: "3", name: "Short-term bond fund", units: 120, value: 1200000 },
  { id: "4", name: "Cash sweep", units: 1, value: 18422 },
];

const sections = [
  "Money",
  "Ledger",
  "Budgets",
  "Overview parts",
  "Charts",
  "Filtering",
  "Controls",
  "Overlays",
  "Agents",
  "Recent changes",
  "Backups",
  "States",
];
const slug = (name: string) => name.toLowerCase().replace(/\s+/g, "-");

function Group({ name, children }: { name: string; children: ReactNode }) {
  return (
    <section
      id={slug(name)}
      aria-labelledby={`${slug(name)}-title`}
      className="scroll-mt-4 border-t border-line-strong pt-6"
    >
      <h2 id={`${slug(name)}-title`} className="mb-5 text-title">
        {name}
      </h2>
      <div className="flex flex-col gap-8">{children}</div>
    </section>
  );
}

/** A named example. */
function Case({
  name,
  children,
  className,
}: {
  name: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`min-w-0 ${className ?? ""}`}>
      <h3 className="mb-2 text-small font-medium text-ink-3">{name}</h3>
      {children}
    </div>
  );
}

export default function Gallery() {
  const router = useRouter();
  const choice = useThemeChoice();
  const [filters, setFilters] = useState<Filter[]>([
    { field: "category", value: "dining", negated: false },
    { field: "account", value: "checking", negated: true },
  ]);
  const [range, setRange] = useState<DateRange>({
    from: "2026-03-01",
    to: TODAY,
  });
  const [on, setOn] = useState(true);
  const [checked, setChecked] = useState(true);
  const [filed, file] = useState<Category>(categories.dining);
  const [view, setView] = useState<"month" | "year">("month");
  const [account, setAccount] = useState<"all" | "card" | "joint">("all");
  const [selected, setSelected] = useState("coffee");
  const [picked, setPicked] = useState("books");
  const [search, setSearch] = useState("");
  const [palette, setPalette] = useState(false);
  const [queue, setQueue] = useState([
    { txn: by("coffee"), suggested: categories.dining },
  ]);
  const figures = monthFigures();
  const spentBy = (["groceries", "dining", "transport", "fun"] as const).map(
    (id) => ({ category: categories[id], cents: figures.spentIn(id) }),
  );

  return (
    <>
      <PageHeader
        title="Gallery"
        aside="Every part, in every state."
        actions={
          <SegmentedControl
            label="Theme"
            value={choice}
            onChange={setTheme}
            options={[
              { value: "system", label: "System" },
              { value: "light", label: "Light" },
              { value: "dark", label: "Dark" },
            ]}
          />
        }
      />
      <Link
        to="/gallery/sample-overview"
        className={buttonClass({ variant: "primary" })}
      >
        Open the sample Overview
      </Link>
      <Link
        to="/gallery/screens/$name"
        params={{ name: "transactions" }}
        className={buttonClass({ variant: "quiet" })}
      >
        Explore sample screens
      </Link>
      <nav aria-label="Gallery sections" className="mt-4 mb-10">
        <ul className="flex flex-wrap gap-x-1">
          {sections.map((name) => (
            <li key={name}>
              <a
                href={`#${slug(name)}`}
                className="inline-flex min-h-11 items-center rounded-tag px-2 text-small font-medium text-ink-2 underline decoration-line-strong underline-offset-4 hover:text-ink md:min-h-8"
              >
                {name}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <div className="flex flex-col gap-14">
        <Group name="Money">
          <Case name="Sizes">
            <div className="flex flex-wrap items-baseline gap-x-8 gap-y-2">
              <MoneyAmount cents={59500} size="hero" />
              <MoneyAmount cents={29032} size="large" />
              <MoneyAmount cents={-200000} size="figure" />
              <MoneyAmount cents={-13000} size="row" />
              <MoneyAmount cents={2500} size="small" />
            </div>
          </Case>
          <Case name="Kinds, unknown and very large">
            <dl className="grid max-w-xl grid-cols-[1fr_auto] gap-x-4 gap-y-1">
              {(
                [
                  ["Spent (flow)", -13000, "flow"],
                  ["Refund (flow)", 2500, "flow"],
                  ["Card balance (balance)", -200000, "balance"],
                  ["Checking balance (balance)", 200000, "balance"],
                  ["Up on February (delta)", 4000, "delta"],
                  ["Balance the bank didn’t send", null, "balance"],
                  ["Zero", 0, "balance"],
                  ["A very large sum", -123456789012, "balance"],
                ] as const
              ).map(([label, cents, kind]) => (
                <div key={label} className="contents">
                  <dt className="min-w-0 text-ink-2">{label}</dt>
                  <dd className="text-right">
                    <MoneyAmount cents={cents} kind={kind} size="row" />
                  </dd>
                </div>
              ))}
            </dl>
          </Case>
          <Case name="Category chips and marks">
            <div className="flex flex-wrap items-center gap-2">
              {Object.values(categories).map((category) => (
                <CategoryChip key={category.id} category={category} />
              ))}
              <CategoryChip category={null} />
              <CategoryMark category={categories.dining} />
              <CategoryMark category={categories.dining} pending />
              <CategoryMark category={null} />
              <CategoryMark category={categories.rent} size="sm" />
            </div>
          </Case>
          <Case name="Tags">
            <div className="flex flex-wrap gap-2">
              <Tag>Pending</Tag>
              <Tag tone="accent">Review</Tag>
              <Tag tone="good">Refund</Tag>
              <Tag tone="warn">Price up</Tag>
              <Tag tone="over">Overdue</Tag>
            </div>
          </Case>
        </Group>

        <Group name="Ledger">
          <Case name="Grouped by day, with one row selected">
            <TransactionList
              txns={ledger}
              today={TODAY}
              selectedId={picked}
              onSelect={(txn) => setPicked(txn.id)}
              headingLevel={3}
            />
          </Case>
          {rows.map(({ state, txn }) => (
            <Case key={state} name={state}>
              <Panel className="overflow-hidden">
                <TransactionRow
                  txn={txn}
                  date="Mar 9"
                  onSelect={() => setSelected(txn.id)}
                  selected={selected === txn.id}
                />
              </Panel>
            </Case>
          ))}
          <Case name="Loading">
            <Panel>
              <TransactionRowSkeleton />
            </Panel>
          </Case>
          <Case name="Table, sortable">
            <Panel className="overflow-hidden py-1">
              <DataTable
                caption="Holdings"
                rows={holdings}
                rowKey={(row) => row.id}
                columns={[
                  {
                    key: "name",
                    header: "Holding",
                    sort: (row) => row.name,
                    cell: (row) => (
                      <span className="block truncate" title={row.name}>
                        {row.name}
                      </span>
                    ),
                  },
                  {
                    key: "units",
                    header: "Units",
                    numeric: true,
                    wide: true,
                    sort: (row) => row.units,
                    cell: (row) => row.units.toFixed(2),
                  },
                  {
                    key: "value",
                    header: "Value",
                    numeric: true,
                    sort: (row) => row.value,
                    cell: (row) => <MoneyAmount cents={row.value} />,
                  },
                ]}
              />
            </Panel>
          </Case>
        </Group>

        <Group name="Budgets">
          <div className="grid gap-4 md:grid-cols-2">
            {bars.map((bar) => (
              <Case key={bar.label} name={bar.label}>
                <Panel className="p-4">
                  <BudgetBar
                    category={bar.category}
                    budgetCents={bar.budget}
                    spentCents={bar.spent}
                    rolloverCents={bar.rollover}
                    day={10}
                    daysInMonth={31}
                  />
                </Panel>
              </Case>
            ))}
            <Case name="Loading">
              <Panel className="p-4">
                <BudgetBarSkeleton />
              </Panel>
            </Case>
          </div>
        </Group>

        <Group name="Overview parts">
          <div className="grid gap-8 md:grid-cols-2">
            <Case name="Free to spend">
              <Statement>
                <FreeToSpend
                  month={MONTH}
                  freeCents={59500}
                  budgetCents={259000}
                  spentCents={180000}
                  toComeCents={19500}
                  daysLeft={22}
                />
              </Statement>
            </Case>
            <Case name="Running ahead">
              <Statement>
                <FreeToSpend
                  month={MONTH}
                  freeCents={26000}
                  budgetCents={259000}
                  spentCents={213500}
                  toComeCents={19500}
                  daysLeft={22}
                  ahead
                />
              </Statement>
            </Case>
            <Case name="Over for the month">
              <Statement>
                <FreeToSpend
                  month={MONTH}
                  freeCents={-12840}
                  budgetCents={259000}
                  spentCents={290340}
                  toComeCents={-18500}
                  daysLeft={4}
                />
              </Statement>
            </Case>
            <Case name="To review">
              <ReviewList
                items={queue}
                today={TODAY}
                onAnswer={(item) => {
                  setQueue([]);
                  notify(`Filed under ${item.suggested!.name}`, () =>
                    setQueue([item as (typeof queue)[number]]),
                  );
                }}
              />
            </Case>
            <Case name="Nothing to review">
              <ReviewList items={[]} today={TODAY} onAnswer={() => {}} />
            </Case>
          </div>
          <Case name="Named figures with their change">
            <Panel className="grid divide-y divide-line md:grid-cols-3 md:divide-x md:divide-y-0">
              <Kpi
                className="p-4 md:p-5"
                label="Spent in February"
                cents={246800}
                deltaCents={-13400}
                versus="January"
                upIsGood={false}
                trend={[310000, 295000, 362000, 260200, 246800]}
              />
              <Kpi
                className="p-4 md:p-5"
                label="Net worth"
                cents={4183200}
                deltaCents={121500}
                versus="February"
                trend={[3710000, 3802000, 3905000, 4061700, 4183200]}
              />
              <Kpi className="p-4 md:p-5" label="Card balance" cents={null} />
            </Panel>
          </Case>
          <Case name="Sparkline">
            <Sparkline
              values={[5, 7, 6, 9, 8, 12]}
              label="Rising from 5 to 12 over six months"
            />
          </Case>
        </Group>

        <Group name="Charts">
          <Case name="Spending pace">
            <Panel className="p-4">
              <PaceChart
                month={MONTH}
                daysInMonth={DAYS_IN_MONTH}
                spentCents={figures.spentByDay}
                allowanceCents={figures.allowanceCents}
              />
            </Panel>
          </Case>
          <Case name="Category trends">
            <Panel className="p-4">
              <TrendChart
                months={months}
                summary="Monthly spending from October to March: groceries, dining out and getting around. Dining out fell from $528 in December to $298 in March."
                series={trends.map((t) => ({
                  name: t.category.name,
                  cents: t.cents,
                }))}
              />
            </Panel>
          </Case>
          <div className="grid gap-8 lg:grid-cols-2">
            <Case name="Money in and out">
              <Panel className="p-4">
                <InOutChart months={inOut} />
              </Panel>
            </Case>
            <Case name="Where it went">
              <Panel className="p-4">
                <DonutChart slices={spentBy} label="Everyday spending" />
              </Panel>
            </Case>
          </div>
          <Case name="Nothing to chart">
            <div className="grid gap-4 lg:grid-cols-2">
              <Panel className="p-4">
                <InOutChart months={[]} />
              </Panel>
              <Panel className="p-4">
                <DonutChart slices={[]} label="Everyday spending" />
              </Panel>
              <Panel className="p-4">
                <TrendChart months={[]} series={[]} summary="No trends yet." />
              </Panel>
              <Panel className="p-4">
                <SankeyChart
                  nodes={[]}
                  links={[]}
                  summary="No cash flow yet."
                  height={240}
                />
              </Panel>
            </div>
          </Case>
          <Case name="Cash flow">
            <Panel className="p-4">
              <SankeyChart
                summary="March so far: $5,000 of income. $1,500 to rent, $121.40 groceries, $88 getting around, $58 fun, $37.60 dining out, $12 subscriptions, and $3,183 not yet spent."
                nodes={[
                  { name: "Income", neutral: true },
                  { name: "Not spent", neutral: true },
                  { name: "Rent" },
                  { name: "Groceries" },
                  { name: "Getting around" },
                  { name: "Fun" },
                  { name: "Dining out" },
                  { name: "Subscriptions" },
                ]}
                links={[
                  { from: "Income", to: "Not spent", cents: 318300 },
                  { from: "Income", to: "Rent", cents: 150000 },
                  { from: "Income", to: "Groceries", cents: 12140 },
                  { from: "Income", to: "Getting around", cents: 8800 },
                  { from: "Income", to: "Fun", cents: 5800 },
                  { from: "Income", to: "Dining out", cents: 3760 },
                  { from: "Income", to: "Subscriptions", cents: 1200 },
                ]}
              />
            </Panel>
          </Case>
        </Group>

        <Group name="Filtering">
          <Case name="Filters, with NOT">
            <FilterBar
              search={{
                value: search,
                onChange: setSearch,
                label: "Search transactions",
              }}
              filters={filters}
              onChange={setFilters}
              fields={[
                {
                  field: "category",
                  label: "Category",
                  options: Object.values(categories).map((c) => ({
                    id: c.id,
                    label: c.name,
                    category: c,
                  })),
                },
                {
                  field: "account",
                  label: "Account",
                  options: [
                    { id: "card", label: "Everyday card" },
                    { id: "checking", label: "Joint checking" },
                  ],
                },
              ]}
            />
          </Case>
          <Case name="Date range">
            <DateRangePicker value={range} today={TODAY} onChange={setRange} />
          </Case>
        </Group>

        <Group name="Controls">
          <Case name="Buttons">
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="primary">Connect a bank</Button>
              <Button>Mark reviewed</Button>
              <Button variant="quiet">Cancel</Button>
              <Button variant="danger">Disconnect</Button>
              <Button disabled>Not yet</Button>
              <Button size="sm">
                <PlusIcon width="16" height="16" />
                Add category
              </Button>
              <Tooltip content="Search">
                <IconButton label="Search">
                  <SearchIcon />
                </IconButton>
              </Tooltip>
              <IconButton label="Confirm">
                <CheckIcon />
              </IconButton>
            </div>
          </Case>
          <Case name="Fields">
            <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
              <TextField
                label="Merchant"
                defaultValue="Maple Market"
                hint="The bank’s own description is kept."
              />
              <TextField label="Note" placeholder="What was it for?" />
              <MoneyField label="Monthly budget" defaultCents={30000} />
              <TextField
                label="Token name"
                defaultValue=""
                error="Give the token a name"
              />
              <Select
                label="Account"
                value={account}
                onChange={setAccount}
                options={[
                  { value: "all", label: "All accounts" },
                  { value: "card", label: "Everyday card" },
                  { value: "joint", label: "Joint checking" },
                ]}
              />
              <div className="flex flex-col gap-1">
                <span className="text-small font-medium text-ink-2">
                  Period
                </span>
                <SegmentedControl
                  label="Period"
                  value={view}
                  onChange={setView}
                  options={[
                    { value: "month", label: "This month" },
                    { value: "year", label: "This year" },
                  ]}
                />
              </div>
              <CategoryField
                label="Category"
                category={filed}
                placeholder="Choose a category"
                categories={allCategories}
                type={filed.type}
                rest="ask"
                onPick={file}
              />
              <Switch
                label="Budgets"
                hint="Turn off to compare with your usual spend."
                checked={on}
                onChange={setOn}
              />
              <Checkbox
                label="Roll unspent money over"
                checked={checked}
                onChange={setChecked}
              />
            </div>
          </Case>
          <div className="pointer-coarse:hidden">
            <Case name="Keyboard hints">
              <KeyHints
                hints={[
                  { keys: ["J", "K"], action: "move" },
                  { keys: ["C"], action: "category" },
                  { keys: ["E"], action: "exclude" },
                  { keys: ["↵"], action: "open" },
                ]}
              />
            </Case>
          </div>
        </Group>

        <Group name="Overlays">
          <Case name="Drawer, dialog, menus, palette and toasts">
            <div className="flex flex-wrap gap-3">
              <Drawer
                title="Maple Market"
                description="Tue, March 3 · Everyday card"
                trigger={<Button>Open drawer</Button>}
              >
                <p className="text-figure-lg">
                  <MoneyAmount cents={-8640} kind="flow" size="large" />
                </p>
                <div className="mt-3">
                  <CategoryChip category={categories.groceries} />
                </div>
                <div className="mt-6 flex flex-col gap-4">
                  <TextField label="Note" placeholder="What was it for?" />
                  <Checkbox
                    label="Exclude from budgets"
                    checked={checked}
                    onChange={setChecked}
                  />
                  <Button variant="primary">Save note</Button>
                </div>
              </Drawer>
              <Dialog
                title="Set a budget"
                description="Applies from March onwards."
                trigger={<Button>Open dialog</Button>}
              >
                <MoneyField label="Monthly amount" defaultCents={30000} />
                <div className="mt-4 flex justify-end">
                  <Button variant="primary">Save budget</Button>
                </div>
              </Dialog>
              <ConfirmDialog
                title="Disconnect Harbor Credit Union?"
                description="Syncing stops and your history stays. The login slot it used isn’t returned."
                confirmLabel="Disconnect"
                onConfirm={() => notify("Disconnected. History is kept.")}
                trigger={<Button variant="danger">Disconnect…</Button>}
              />
              <Menu
                trigger={
                  <Button>
                    <MoreIcon />
                    Row actions
                  </Button>
                }
              >
                <MenuItem onSelect={() => notify("Marked reviewed")}>
                  Mark reviewed
                </MenuItem>
                <MenuItem onSelect={() => notify("Excluded")}>Exclude</MenuItem>
                <MenuItem onSelect={() => notify("Split")}>Split…</MenuItem>
              </Menu>
              <Popover title="About pace" trigger={<Button>Popover</Button>}>
                <p className="max-w-60 text-small">
                  Pace is an even path through the month, with bills taken out.
                </p>
              </Popover>
              <Button onClick={() => setPalette(true)}>
                Open command palette
              </Button>
              <Button
                onClick={() =>
                  notify("Filed under Dining out", () => notify("Undone"))
                }
              >
                Show toast
              </Button>
            </div>
            {palette && (
              <Palette.Part
                open
                onOpenChange={setPalette}
                onFail={() => {
                  setPalette(false);
                  notifyLoadFailure("search");
                }}
                commands={[
                  {
                    id: "a",
                    label: "Mark all reviewed",
                    group: "Actions",
                    run: () => notify("All reviewed"),
                  },
                ]}
              />
            )}
          </Case>
        </Group>

        <Group name="Agents">
          {(
            [
              ["Two connected", sampleAgents, false],
              ["None", [], false],
              ["Loading", undefined, false],
              ["Failed", undefined, true],
            ] as const
          ).map(([name, agents, failed]) => (
            <Case key={name} name={name} className="max-w-2xl">
              <AgentsView
                agents={agents && [...agents]}
                failedToLoad={failed}
                adding={false}
                origin="http://budget.test"
                onOpen={() => {}}
                onAdd={() => {}}
                onRemove={(agent) => notify(`${agent.name} removed`)}
                onRetry={() => notify("Trying again")}
              />
            </Case>
          ))}
        </Group>

        <Group name="Alerts">
          {(
            [
              ["No webhook", null],
              [
                "Getting through",
                { waiting: 0, lastSentAt: "2026-03-09T12:00:00Z", error: null },
              ],
              [
                "Not getting through",
                { waiting: 2, lastSentAt: null, error: "It answered 401." },
              ],
            ] as const
          ).map(([name, state]) => (
            <Case key={name} name={name} className="max-w-2xl">
              <WebhookView
                webhook={
                  state && {
                    ...state,
                    address: "https://example.com/webhooks/budget-buddy",
                    connectedAt: "2026-03-01T12:00:00Z",
                  }
                }
                onAdd={() => {}}
                onTest={() => notify("Test sent")}
                onRemove={() => notify("Webhook removed")}
              />
            </Case>
          ))}
        </Group>

        <Group name="Recent changes">
          {(
            [
              ["Changes by two", sampleActivity, false],
              ["Nothing yet", [], false],
              ["Loading the list", undefined, false],
              ["List failed", undefined, true],
            ] as const
          ).map(([name, items, failed]) => (
            <Case key={name} name={name} className="max-w-2xl">
              <ActivityView
                items={items && [...items]}
                left={sampleLeft}
                failedToLoad={failed}
                hasMore={Boolean(items?.length)}
                onUndo={() => notify("Undone")}
                onLines={async (item) => item.lines}
                onMore={() => notify("Older ones")}
                onRetry={() => notify("Trying again")}
              />
            </Case>
          ))}
        </Group>

        <Group name="Backups">
          {(
            [
              ["Normal", sampleBackups.normal, false],
              ["Running", sampleBackups.normal, true],
              ["Last one failed, one damaged", sampleBackups.failed, false],
              ["Empty", sampleBackups.empty, false],
              ["Loading", undefined, false],
            ] as const
          ).map(([name, data, running]) => (
            <Case key={name} name={name} className="max-w-2xl">
              <BackupsView
                data={data}
                now={sampleBackupsNow}
                running={running}
                onBackUp={() => notify("Backed up")}
                onRetry={() => notify("Trying again")}
              />
            </Case>
          ))}
          <Case name="Warnings for Overview" className="max-w-2xl">
            <div className="flex flex-col gap-3">
              {(["failed", "old", "missing"] as const).map((kind) => (
                <BackupWarning
                  key={kind}
                  linkToSettings
                  trouble={{
                    kind,
                    latestAt:
                      kind === "missing"
                        ? null
                        : sampleBackups.normal.items.at(-1)!.at,
                    message:
                      kind === "failed"
                        ? "The disk is full. Free some space, then back up again."
                        : null,
                  }}
                />
              ))}
            </div>
          </Case>
        </Group>

        <Group name="States">
          <Case name="Skeletons">
            <Panel className="flex flex-col gap-3 p-4">
              <Skeleton className="h-10 w-40" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-2/3" />
            </Panel>
          </Case>
          <Case name="Empty">
            <Panel>
              <EmptyState
                headingLevel={3}
                art={<TransactionsArt />}
                title="Nothing matches those filters"
                actions={
                  <Button onClick={() => setFilters([])}>Clear filters</Button>
                }
              >
                Your transactions are all still here. Try removing one filter.
              </EmptyState>
            </Panel>
          </Case>
          <Case name="Error">
            <Panel>
              <ErrorState
                headingLevel={3}
                title="Couldn’t load transactions"
                onRetry={() => notify("Trying again")}
              >
                Your data is fine. Check the server is running and try again.
              </ErrorState>
            </Panel>
          </Case>
          <Case name="Whole pages">
            <p className="flex flex-wrap gap-3">
              <Link to="/gallery/error" className={buttonClass()}>
                Show the error page
              </Link>
              <Button onClick={() => router.history.push("/no-such-page")}>
                Show the not-found page
              </Button>
            </p>
          </Case>
        </Group>
      </div>
    </>
  );
}

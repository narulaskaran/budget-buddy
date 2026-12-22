import { useState, useEffect, useRef } from "react";
import { TransactionList } from "@/components/transaction-list";
import {
  FilterBar,
  type Filter,
  type FilterField,
} from "@/components/filter-bar";
import { MoneyAmount } from "@/components/money-amount";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  RefundIcon,
} from "@/components/icons";
import { Menu, MenuItem } from "@/components/ui/menu";
import { Button, IconButton } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { TextField, Checkbox } from "@/components/ui/field";
import { EmptyState } from "@/components/ui/states";
import { PageHeader } from "@/shell/page-header";
import { isBusy } from "@/shell/shortcuts";
import type { Txn, Category } from "@/types";
import { Content, type Status, row, meta, stack } from "../shared";
const keys = {
  j: "Next",
  k: "Previous",
  enter: "Mark reviewed",
  o: "Own account",
  s: "Spending",
  c: "Category",
  x: "Exclude",
  t: "Tag",
  n: "Note",
  d: "Open details",
  z: "Undo",
  h: "Keyboard help",
};
export type Edit =
  | "Mark reviewed"
  | "Own account"
  | "Spending"
  | "Category"
  | "Exclude"
  | "Tag"
  | "Note";
export type Query = { search: string; filters: Filter[]; review: boolean };
export type TransactionsProps = Status & {
  txns: Txn[];
  today: string;
  query: Query;
  fields: FilterField[];
  categories: Category[];
  count: number;
  remaining: number;
  net: number;
  onQuery: (q: Query) => void;
  onOpen: (t: Txn) => void;
  onUndo: () => void;
  onEdit: (ids: string[] | "all", edit: Edit, value?: string) => void;
  onConnect: () => void;
};
export function Transactions(p: TransactionsProps) {
  const { txns, query, onQuery } = p;
  const queue = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (query.review) queue.current?.focus({ preventScroll: true });
  }, [query.review]);
  const [index, move] = useState(0);
  const [selection, select] = useState<string[] | "all" | null>(null);
  const [sheet, show] = useState<Edit | "Keyboard help" | null>(null);
  const [value, type] = useState("");
  const current = txns[Math.min(index, txns.length - 1)];
  const count = selection === "all" ? p.count : (selection?.length ?? 0);
  function change(q: Partial<Query>) {
    move(0);
    select(null);
    onQuery({ ...query, ...q });
  }
  function apply(edit: Edit, v?: string) {
    if (current) p.onEdit(selection ?? [current.id], edit, v);
    show(null);
    select(null);
  }
  function run(key: string) {
    if (key === "h") return show("Keyboard help");
    if (key === "z") return p.onUndo();
    if (!current || selection) return;
    if (key === "j" || key === "k") {
      move(
        Math.max(
          0,
          Math.min(
            txns.length - 1,
            txns.indexOf(current) + (key === "j" ? 1 : -1),
          ),
        ),
      );
      return;
    }
    if (key === "d") return p.onOpen(current);
    if (current.transfer && key === "enter") return;
    if (!current.transfer && ["o", "s"].includes(key)) return;
    const edit = keys[key as keyof typeof keys] as Edit;
    if (["c", "t", "n"].includes(key)) {
      type("");
      show(edit);
    } else apply(edit);
  }
  useEffect(() => {
    function handle(e: KeyboardEvent) {
      const key = e.key.toLowerCase();
      if (
        isBusy(e) ||
        sheet ||
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        !Object.hasOwn(keys, key) ||
        (!query.review && key !== "h") ||
        (key === "enter" && (e.target as HTMLElement)?.closest("button,a"))
      )
        return;
      e.preventDefault();
      if (key === "j" || key === "k") queue.current?.focus();
      run(key);
    }
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  });
  const filtered = query.search || query.filters.length;
  return (
    <>
      <PageHeader
        title="Transactions"
        actions={
          <div className="flex gap-2">
            <Button
              className="max-md:hidden any-pointer-coarse:hidden"
              size="sm"
              variant="quiet"
              onClick={() => run("h")}
            >
              Keys
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={() => change({ review: !query.review })}
            >
              {query.review ? "All transactions" : "To review · " + p.remaining}
            </Button>
          </div>
        }
      />
      <Content
        {...p}
        empty="Your transactions will appear here"
        action={<Button onClick={p.onConnect}>Connect a bank</Button>}
      >
        <div className={stack + " max-md:has-[[data-review-bar]]:pb-40"}>
          <div
            className={
              row +
              " [&>div:first-child>label]:max-sm:w-auto [&>div:first-child>label]:max-sm:flex-1 [&>div:first-child]:max-sm:w-full"
            }
          >
            <FilterBar
              fields={p.fields}
              filters={query.filters}
              onChange={(filters) => change({ filters })}
              search={{
                label: "Search transactions",
                value: query.search,
                onChange: (search) => change({ search }),
              }}
            />
            <div className="flex items-center gap-3">
              <div aria-live="polite" className={meta}>
                {p.count} matches · Net{" "}
                <MoneyAmount className="text-ink" size="row" cents={p.net} />
              </div>
              <Button size="sm" onClick={() => select(selection ? null : [])}>
                {selection ? "Cancel" : "Select"}
              </Button>
            </div>
          </div>
          {selection && (
            <div
              className={
                row +
                " sticky top-0 z-20 rounded-panel bg-raised p-4 shadow-modal"
              }
            >
              <strong>{count} selected</strong>
              <Button size="sm" onClick={() => select("all")}>
                All {p.count} matches
              </Button>
              {(["Mark reviewed", "Exclude", "Category"] as const).map(
                (edit) => (
                  <Button
                    key={edit}
                    size="sm"
                    disabled={!count}
                    onClick={() => {
                      type("");
                      show(edit);
                    }}
                  >
                    {edit}
                  </Button>
                ),
              )}
            </div>
          )}
          {query.review && current && !selection && (
            <div
              ref={queue}
              tabIndex={-1}
              data-review-bar=""
              className="fixed inset-x-0 bottom-[calc(3.5625rem+env(safe-area-inset-bottom))] z-20 grid gap-2 border-t border-line bg-raised p-3 shadow-raised md:sticky md:top-0 md:bottom-auto md:rounded-panel md:border md:p-4"
            >
              <div className="flex items-baseline gap-2" aria-live="polite">
                <strong className="min-w-0 truncate">{current.merchant}</strong>
                <MoneyAmount
                  size="row"
                  kind="flow"
                  neutral={current.transfer}
                  cents={current.amountCents}
                />
                <span className={meta + " ml-auto shrink-0"}>
                  {p.remaining} left
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <div className="flex w-full gap-1 md:w-auto md:gap-2">
                  {(current.transfer
                    ? (["o", "s", "c"] as const)
                    : (["enter", "c", "x"] as const)
                  ).map((k) => (
                    <Button
                      key={k}
                      size="sm"
                      className="max-md:flex-1 max-md:px-2"
                      variant={k === "enter" ? "primary" : "secondary"}
                      onClick={() => run(k)}
                    >
                      {keys[k]}
                    </Button>
                  ))}
                </div>
                <div className="flex w-full items-center gap-1 md:w-auto">
                  <IconButton
                    label="Previous"
                    disabled={current === txns[0]}
                    onClick={() => run("k")}
                  >
                    <ChevronLeftIcon />
                  </IconButton>
                  <IconButton
                    label="Next"
                    disabled={current === txns.at(-1)}
                    onClick={() => run("j")}
                  >
                    <ChevronRightIcon />
                  </IconButton>
                  <IconButton label="Undo" onClick={() => run("z")}>
                    <RefundIcon />
                  </IconButton>
                  <Menu
                    align="end"
                    trigger={
                      <Button size="sm" variant="quiet" className="ml-auto">
                        More
                      </Button>
                    }
                  >
                    {(["d", "t", "n", "x"] as const)
                      .filter((k) => k !== "x" || current.transfer)
                      .map((k) => (
                        <MenuItem key={k} onSelect={() => run(k)}>
                          {keys[k]}
                        </MenuItem>
                      ))}
                  </Menu>
                </div>
              </div>
            </div>
          )}
          <TransactionList
            txns={txns}
            today={p.today}
            selectedId={query.review ? current?.id : undefined}
            onSelect={p.onOpen}
            action={
              selection
                ? (t) => (
                    <Checkbox
                      label={
                        <span className="sr-only">Select {t.merchant}</span>
                      }
                      checked={selection === "all" || selection.includes(t.id)}
                      onChange={(checked) =>
                        select(
                          checked
                            ? [...selection, t.id]
                            : (selection === "all"
                                ? txns.map((x) => x.id)
                                : selection
                              ).filter((id) => id !== t.id),
                        )
                      }
                    />
                  )
                : undefined
            }
            empty={
              filtered ? (
                <EmptyState
                  title="No matches"
                  actions={
                    <Button onClick={() => change({ search: "", filters: [] })}>
                      Clear filters
                    </Button>
                  }
                >
                  Try a shorter search or remove a filter.
                </EmptyState>
              ) : (
                <EmptyState title="✓ All caught up">
                  <span className="text-aside">A clean page for tomorrow.</span>
                </EmptyState>
              )
            }
          />
        </div>
      </Content>
      <Drawer
        title={sheet ?? "Edit"}
        open={!!sheet}
        onOpenChange={(v) => {
          if (!v) show(null);
        }}
      >
        {sheet === "Keyboard help" ? (
          <dl>
            {Object.entries(keys).map(([k, label]) => (
              <div key={k} className={row + " border-b border-line py-2"}>
                <dt>{label}</dt>
                <dd>
                  <kbd>{k}</kbd>
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          sheet && (
            <div className={stack}>
              <p>
                {selection
                  ? count + " matching transactions"
                  : current?.merchant}{" "}
                · {sheet === "Exclude" ? "Remove from spending totals" : sheet}
              </p>
              {["Category", "Tag", "Note"].includes(sheet) ? (
                <TextField
                  label={sheet === "Category" ? "Find category" : sheet}
                  value={value}
                  onChange={(e) => type(e.target.value)}
                />
              ) : null}
              {sheet === "Category" ? (
                p.categories
                  .filter((c) =>
                    c.name.toLowerCase().includes(value.toLowerCase()),
                  )
                  .map((c) => (
                    <Button key={c.id} onClick={() => apply(sheet, c.id)}>
                      {c.name}
                    </Button>
                  ))
              ) : (
                <Button variant="primary" onClick={() => apply(sheet, value)}>
                  Apply
                </Button>
              )}
            </div>
          )
        )}
      </Drawer>
    </>
  );
}

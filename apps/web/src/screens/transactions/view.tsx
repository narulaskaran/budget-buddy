import { useState, useEffect, useRef, type ReactNode } from "react";
import { TransactionList, type Virtual } from "@/components/transaction-list";
import {
  LedgerHeadings,
  TransactionRowSkeleton,
} from "@/components/transaction-row";
import {
  FilterBar,
  type Filter,
  type FilterField,
} from "@/components/filter-bar";
import { CategoryChoices, CategoryPicker } from "@/components/category-picker";
import { MoneyAmount } from "@/components/money-amount";
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  RefundIcon,
} from "@/components/icons";
import { Menu, MenuItem } from "@/components/ui/menu";
import { Button, buttonClass, IconButton } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { TextField, Checkbox } from "@/components/ui/field";
import { Kbd } from "@/components/ui/kbd";
import { Panel } from "@/components/ui/panel";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/states";
import { TransactionsArt } from "@/shell/art";
import { PageHeader } from "@/shell/page-header";
import { isBusy } from "@/shell/shortcuts";
import {
  doubtWords,
  guessWords,
  otherWord,
  percent,
  transferWords,
} from "@/lib/question";
import { noCategory, typeOf } from "@/lib/txn-type";
import { usePhone } from "@/lib/use-media";
import type { Txn, Category, TxnType } from "@/types";
import { FileSelection } from "./file-selection.tsx";
import { Remember } from "./remember.tsx";
import { SuggestionWords } from "./suggestion";
import { Content, type Status, row, meta, stack } from "../shared";
const keys = {
  j: "Next",
  k: "Previous",
  enter: "Accept, or mark reviewed",
  a: "Accept suggestion",
  r: "Mark reviewed as it is",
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
  /** Newest first: what has been loaded of what matches. */
  txns: Txn[];
  today: string;
  query: Query;
  fields: FilterField[];
  categories: Category[];
  /** Tags already in use, to choose from. */
  tags?: string[];
  /** How many match, and their net. Unknown while being asked. */
  count: number | undefined;
  /** Where the matching rows can be had as CSV. */
  exportHref?: string;
  /** True while `count` is still the previous filter's placeholder. */
  staleCount?: boolean;
  remaining: number | undefined;
  net: number | undefined;
  /** More matches are still on their way. */
  more?: boolean;
  /** Loading another page failed after rows were already shown. */
  moreError?: boolean;
  onRetryMore?: () => void;
  virtual?: Virtual;
  onQuery: (q: Query) => void;
  onOpen: (t: Txn) => void;
  /** The row whose detail is open, kept in view. */
  openId?: string;
  onUndo: () => void;
  /**
   * `value` is a category id, a tag name or the note. `type` comes with
   * "Category" when the rows are to count as something else.
   */
  onEdit: (
    ids: string[] | "all",
    edit: Edit,
    value?: string,
    type?: TxnType,
    /** Answers the next ones like it the same way. */
    remember?: boolean,
  ) => void;
  onConnect: () => void;
};
/**
 * What a row is most likely filed as. One that may be a transfer is asked about
 * as if it is not: the other answer needs no category.
 */
const filedAs = (t: Txn): TxnType =>
  !t.question ? typeOf(t) : t.guess?.type === "income" ? "income" : "regular";

/** A guess that a row counts as the wrong thing, for a person to settle. */
const doubtOf = (t: Txn) =>
  !t.question && t.guess && t.guess.type !== typeOf(t) ? t.guess : undefined;

/** As long as Overview takes to let an answered row go. */
const LEAVING_MS = 200;

export function Transactions(p: TransactionsProps) {
  const { query, onQuery } = p;
  // A click that answers a row holds the list still for a moment. The next row
  // would otherwise slide under the pointer and take a second click. The keys
  // have no such trouble: they move to the next row themselves.
  const [still, hold] = useState<{ id: string; txns: Txn[] }>();
  const txns = still?.txns ?? p.txns;
  useEffect(() => {
    if (!still) return;
    const timer = setTimeout(() => hold(undefined), LEAVING_MS);
    return () => clearTimeout(timer);
  }, [still]);
  function answerRow(t: Txn, edit: Edit, v?: string, keys = false) {
    if (still && !keys) return;
    if (query.review && !keys) hold({ id: t.id, txns });
    p.onEdit([t.id], edit, v);
  }
  const phone = usePhone();
  const queue = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [index, move] = useState(0);
  // The question being asked, by name: rows come and go around it. Undo lets go
  // of it, so that what comes back is asked again.
  const held = useRef<string>(undefined);
  const letGo = useRef(false);
  const [selection, select] = useState<string[] | "all" | null>(null);
  const [sheet, show] = useState<Edit | "Keyboard help" | null>(null);
  // The sheet keeps its words while it slides away.
  const last = useRef<Edit | "Keyboard help">("Keyboard help");
  if (sheet) last.current = sheet;
  const shown = last.current;
  const [value, type] = useState("");
  const kept =
    held.current && !letGo.current
      ? txns.findIndex((t) => t.id === held.current)
      : -1;
  const at = kept < 0 ? Math.max(0, Math.min(index, txns.length - 1)) : kept;
  const current = txns[at];
  useEffect(() => {
    if (!current) return;
    held.current = current.id;
    if (at !== index) move(at);
  });
  function goTo(place: number) {
    letGo.current = false;
    held.current = txns[place]?.id;
    move(place);
  }
  // Ticked for one question only: the next starts unticked.
  const [ticked, tick] = useState<string>();
  const remember = !!current?.question && ticked === current.id;
  const total = p.count ?? 0;
  const count = selection === "all" ? total : (selection?.length ?? 0);
  // The queue takes the keys when it opens, which may be before its rows come.
  const ready = query.review && !!current;
  useEffect(() => {
    if (ready && document.activeElement?.closest("input") === null)
      queue.current?.focus({ preventScroll: true });
  }, [ready]);
  function change(q: Partial<Query>) {
    hold(undefined);
    goTo(0);
    select(null);
    onQuery({ ...query, ...q });
  }
  function apply(edit: Edit, v?: string, type?: TxnType) {
    if (still) return;
    letGo.current = false;
    tick(undefined);
    if (selection) p.onEdit(selection, edit, v, type);
    else if (current) p.onEdit([current.id], edit, v, type, remember);
    show(null);
    select(null);
    // Back to the queue at once: the next key shouldn't wait for the sheet.
    if (query.review) queue.current?.focus({ preventScroll: true });
  }
  function open(edit: Edit) {
    type(edit === "Note" && !selection ? (current?.note ?? "") : "");
    show(edit);
  }
  function run(key: string) {
    if (key === "h") return show("Keyboard help");
    if (key === "z") {
      letGo.current = true;
      return p.onUndo();
    }
    if (!current || selection || still) return;
    if (key === "j" || key === "k") {
      goTo(Math.max(0, Math.min(txns.length - 1, at + (key === "j" ? 1 : -1))));
      return;
    }
    if (key === "d") return p.onOpen(current);
    const { guess } = current;
    if (current.question && guess && ["enter", "s"].includes(key)) {
      if (guess.type === "income")
        return apply("Category", guess.category?.id, "income");
      return key === "s" || guess.type === "regular"
        ? apply("Spending", guess.category?.id)
        : apply("Own account");
    }
    if (current.question && ["enter", "r"].includes(key)) return;
    if (!current.question && ["o", "s"].includes(key)) return;
    // Enter takes what the bar offers first, here as on Overview.
    const { suggestion } = current;
    const doubt = doubtOf(current);
    if (key === "a" || (key === "enter" && (suggestion || doubt))) {
      if (suggestion) apply("Category", suggestion.category.id);
      else if (doubt) apply("Category", doubt.category?.id, doubt.type);
      return;
    }
    if (key === "enter" || key === "r") return apply("Mark reviewed");
    const edit = keys[key as keyof typeof keys] as Edit;
    if (["c", "t", "n"].includes(key)) open(edit);
    else apply(edit);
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
        (!query.review && key !== "h" && key !== "z") ||
        (key === "enter" && (e.target as HTMLElement)?.closest("button,a"))
      )
        return;
      e.preventDefault();
      // A held key must not clear the whole queue.
      if (e.repeat && key !== "j" && key !== "k") return;
      if (key === "j" || key === "k")
        queue.current?.focus({ preventScroll: true });
      run(key);
    }
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  });
  const filtered = query.search || query.filters.length;
  const effect = (edit: Edit) =>
    edit === "Exclude"
      ? "left out of spending totals"
      : "marked reviewed. Unanswered transfers stay out of spending";
  const doubt = current && doubtOf(current);
  return (
    <>
      <PageHeader
        title="Transactions"
        actions={
          <div className="flex gap-2 max-md:w-full">
            <Button
              className="max-md:hidden any-pointer-coarse:hidden"
              size="sm"
              variant="quiet"
              onClick={() => run("h")}
            >
              Shortcuts
            </Button>
            {p.status !== "empty" && (
              <SegmentedControl
                label="Show"
                className="max-md:flex-1"
                value={query.review ? "review" : "all"}
                onChange={(view) => change({ review: view === "review" })}
                options={[
                  { value: "all", label: "All transactions" },
                  {
                    value: "review",
                    label:
                      p.remaining === undefined
                        ? "To review"
                        : "To review · " + p.remaining.toLocaleString("en-US"),
                  },
                ]}
              />
            )}
          </div>
        }
      />
      <Content
        {...p}
        empty="Your transactions will appear here"
        art={<TransactionsArt />}
        hint="Up to two years of them, once a bank is connected: filed for you, and easy to put right."
        action={
          <Button variant="primary" onClick={p.onConnect}>
            Connect a bank
          </Button>
        }
        loading={<LedgerSkeleton />}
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
            <div className="flex items-center gap-3 max-sm:w-full max-sm:justify-between">
              <div aria-live="polite" className={meta} data-totals="">
                {p.count === undefined || p.net === undefined ? (
                  <Skeleton className="h-3.5 w-40" />
                ) : (
                  <>
                    <span className="tabular">
                      {p.count.toLocaleString("en-US")}
                    </span>{" "}
                    {filtered || query.review
                      ? p.count === 1
                        ? "match"
                        : "matches"
                      : p.count === 1
                        ? "transaction"
                        : "transactions"}{" "}
                    <span className="whitespace-nowrap max-sm:block">
                      <span className="max-sm:hidden">· </span>Posted net{" "}
                      <MoneyAmount
                        className="text-ink"
                        size="row"
                        cents={p.net}
                      />
                    </span>
                  </>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {p.exportHref && p.status === "ready" && (
                  <a
                    href={p.exportHref}
                    download=""
                    title="These transactions as CSV"
                    className={buttonClass({ size: "sm", variant: "quiet" })}
                  >
                    Export
                  </a>
                )}
                <Button size="sm" onClick={() => select(selection ? null : [])}>
                  {selection ? "Cancel" : "Select"}
                </Button>
              </div>
            </div>
          </div>
          {selection && (
            <div
              data-selection-bar=""
              className="sticky top-2 z-20 flex flex-wrap items-center gap-2 rounded-panel border border-(--panel-edge) bg-raised p-3 shadow-modal md:px-4"
            >
              <strong className="tabular mr-auto" aria-live="polite">
                {count.toLocaleString("en-US")} selected
              </strong>
              <Button
                size="sm"
                variant="quiet"
                disabled={p.count === undefined || p.staleCount}
                onClick={() => select("all")}
              >
                All {total.toLocaleString("en-US")} matches
              </Button>
              {(["Mark reviewed", "Exclude", "Category"] as const).map(
                (edit) => (
                  <Button
                    key={edit}
                    size="sm"
                    disabled={!count}
                    onClick={() => open(edit)}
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
              className="fixed inset-x-0 bottom-[calc(3.8125rem+env(safe-area-inset-bottom))] z-20 grid gap-2 border-t border-line bg-raised p-3 shadow-raised outline-offset-[-2px] md:sticky md:top-2 md:bottom-auto md:rounded-panel md:border md:p-4"
            >
              <div className="flex items-baseline gap-2" aria-live="polite">
                <strong className="min-w-0 truncate">{current.merchant}</strong>
                <MoneyAmount
                  size="row"
                  kind="flow"
                  neutral={current.transfer}
                  cents={current.amountCents}
                />
                <span className={meta + " tabular ml-auto shrink-0"}>
                  {p.remaining ?? "…"} left
                </span>
              </div>
              <p className="-mt-1 truncate text-small text-ink-3">
                {current.question
                  ? `${transferWords(current.amountCents).ask} · ${current.account}`
                  : `${current.category?.name ?? noCategory(typeOf(current))}${
                      current.guess?.category &&
                      current.guess.category.id === current.category?.id
                        ? `, ${percent(current.guess.sure)}`
                        : ""
                    } · ${current.account}`}
              </p>
              {current.question && current.guess && (
                <p data-slot="guess" className="text-small text-ink-2">
                  {guessWords(current.guess, current.amountCents)}
                </p>
              )}
              {current.question && current.bankWords && (
                <p
                  data-slot="bank-words"
                  className="line-clamp-2 text-small break-words text-ink-2"
                >
                  Bank’s text: {current.bankWords}
                </p>
              )}
              {doubt && !current.suggestion && (
                <p data-slot="guess" className="text-small text-ink-2">
                  {doubtWords(doubt)}
                </p>
              )}
              {current.suggestion && (
                <p
                  data-slot="suggestion"
                  className="line-clamp-2 text-small text-ink-2"
                >
                  <SuggestionWords
                    {...current.suggestion}
                    now={typeOf(current)}
                  />
                </p>
              )}
              {current.question && (
                <Remember
                  txn={current}
                  checked={remember}
                  onChange={(on) => tick(on ? current.id : undefined)}
                />
              )}
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <div className="flex w-full gap-1 md:w-auto md:gap-2">
                  {(current.question
                    ? current.guess && current.guess.type !== "transfer"
                      ? (["s", "o", "c"] as const)
                      : (["o", "s", "c"] as const)
                    : current.suggestion || doubt
                      ? (["enter", "r", "c"] as const)
                      : (["enter", "c", "x"] as const)
                  ).map((k, i) => (
                    <Button
                      key={k}
                      size="sm"
                      className="max-md:flex-1 max-md:px-2"
                      variant={
                        i === 0 && (!current.question || current.guess)
                          ? "primary"
                          : "secondary"
                      }
                      onClick={() => run(k)}
                    >
                      {k === "s"
                        ? otherWord(current.amountCents, current.guess)
                        : k === "r"
                          ? "Keep as is"
                          : k !== "enter"
                            ? keys[k]
                            : current.suggestion || doubt
                              ? "Accept"
                              : "Mark reviewed"}
                      {!phone && (
                        <Kbd className="pointer-coarse:hidden">
                          {k === "enter" ? "↵" : k.toUpperCase()}
                        </Kbd>
                      )}
                    </Button>
                  ))}
                </div>
                <div className="flex w-full items-center gap-1 md:w-auto">
                  <IconButton
                    label="Previous"
                    disabled={at === 0}
                    onClick={() => run("k")}
                  >
                    <ChevronLeftIcon />
                  </IconButton>
                  <IconButton
                    label="Next"
                    disabled={at === txns.length - 1}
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
                      .filter(
                        (k) =>
                          k !== "x" ||
                          current.question ||
                          current.suggestion ||
                          doubt,
                      )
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
          {txns.length > 0 && <LedgerHeadings />}
          {txns.length === 0 && p.more ? (
            <RowsSkeleton />
          ) : (
            <TransactionList
              txns={txns}
              today={p.today}
              virtual={
                p.virtual && {
                  ...p.virtual,
                  clear: !query.review
                    ? { top: 0, bottom: phone ? 72 : 8 }
                    : phone
                      ? { top: 0, bottom: 240 }
                      : { top: 160, bottom: 8 },
                }
              }
              selectedId={query.review && !selection ? current?.id : p.openId}
              leavingId={still?.id}
              onSelect={(t) => {
                if (!still) p.onOpen(t);
              }}
              filing={
                selection
                  ? // The columns stay where they are while choosing rows.
                    () => null
                  : (t) =>
                      // A split has several.
                      !t.splits && (
                        <CategoryPicker
                          category={t.category}
                          categories={p.categories}
                          type={filedAs(t)}
                          now={typeOf(t)}
                          rest="ask"
                          likely={t.likely}
                          of={t.merchant}
                          onPick={(c) => answerRow(t, "Category", c.id)}
                        />
                      )
              }
              action={
                selection
                  ? (t) => (
                      <Checkbox
                        label={
                          <span className="sr-only">Select {t.merchant}</span>
                        }
                        checked={
                          selection === "all" || selection.includes(t.id)
                        }
                        onChange={(checked) =>
                          select(
                            checked
                              ? selection === "all"
                                ? "all"
                                : [...selection, t.id]
                              : (selection === "all"
                                  ? txns.map((x) => x.id)
                                  : selection
                                ).filter((id) => id !== t.id),
                          )
                        }
                      />
                    )
                  : (t) => (
                      <MarkReviewed
                        txn={t}
                        still={!!still}
                        onClick={(keys) =>
                          answerRow(t, "Mark reviewed", undefined, keys)
                        }
                      />
                    )
              }
              empty={
                filtered ? (
                  <Panel>
                    <EmptyState
                      title="No matches"
                      actions={
                        <Button
                          onClick={() => change({ search: "", filters: [] })}
                        >
                          Clear filters
                        </Button>
                      }
                    >
                      Try a shorter search or remove a filter.
                    </EmptyState>
                  </Panel>
                ) : (
                  <CaughtUp onAll={() => change({ review: false })} />
                )
              }
            />
          )}
          {p.moreError && (
            <Panel className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 md:px-5">
              <p role="alert" className="text-small text-ink-2">
                Couldn’t load more transactions. Your data is fine.
              </p>
              <Button size="sm" onClick={p.onRetryMore}>
                Try again
              </Button>
            </Panel>
          )}
        </div>
      </Content>
      <Drawer
        title={shown}
        open={!!sheet}
        initialFocus={
          ["Category", "Tag", "Note"].includes(shown) ? field : undefined
        }
        onOpenChange={(v) => {
          if (!v) show(null);
        }}
      >
        {shown === "Keyboard help" ? (
          <dl>
            {Object.entries(keys).map(([k, label]) => (
              <div key={k} className={row + " border-b border-line py-2"}>
                <dt>{label}</dt>
                <dd>
                  <Kbd>{k === "enter" ? "↵" : k.toUpperCase()}</Kbd>
                </dd>
              </div>
            ))}
          </dl>
        ) : shown === "Category" ? (
          <div className={stack}>
            {selection ? (
              <FileSelection
                // What was not loaded can't be known to be alike.
                rows={
                  selection === "all"
                    ? txns
                    : txns.filter((t) => selection.includes(t.id))
                }
                count={count}
                categories={p.categories}
                disabled={
                  selection === "all" &&
                  (p.count === undefined || !!p.staleCount)
                }
                input={field}
                onFile={(id, type) => apply("Category", id, type)}
              />
            ) : (
              current && (
                <>
                  <p className="text-ink-2">{current.merchant}</p>
                  <CategoryChoices
                    key={current.id}
                    className="rounded-control border border-line"
                    input={field}
                    categories={p.categories}
                    type={filedAs(current)}
                    now={typeOf(current)}
                    rest="ask"
                    likely={current.likely}
                    current={current.category?.id}
                    onPick={(c) => apply("Category", c.id)}
                  />
                </>
              )
            )}
          </div>
        ) : (
          <form
            className={stack}
            onSubmit={(event) => {
              event.preventDefault();
              if (
                selection === "all" &&
                (p.count === undefined || p.staleCount)
              )
                return;
              if (shown !== "Tag" || value.trim()) apply(shown, value);
            }}
          >
            <p className="text-ink-2">
              {selection
                ? `${count.toLocaleString("en-US")} ${count === 1 ? "transaction" : "transactions"} will be ${effect(shown)}.`
                : current?.merchant}
            </p>
            {["Tag", "Note"].includes(shown) && (
              <TextField
                ref={field}
                autoComplete="off"
                label={shown === "Tag" ? "Tag name" : "Note"}
                value={value}
                onChange={(e) => type(e.target.value)}
              />
            )}
            <Button
              type="submit"
              variant="primary"
              disabled={
                selection === "all" && (p.count === undefined || p.staleCount)
              }
            >
              {selection
                ? `Apply to ${count.toLocaleString("en-US")}`
                : "Apply"}
            </Button>
            {shown === "Tag" && !!p.tags?.length && (
              <div className="flex flex-wrap gap-2">
                {p.tags.map((tag) => {
                  const on = !!current?.tags?.includes(tag);
                  return (
                    <Button
                      key={tag}
                      size="sm"
                      aria-pressed={on}
                      className={on ? "bg-accent-wash" : undefined}
                      onClick={() => apply("Tag", tag)}
                    >
                      {on && <CheckIcon width="14" height="14" />}
                      {tag}
                    </Button>
                  );
                })}
              </div>
            )}
          </form>
        )}
      </Drawer>
    </>
  );
}

/** The end of the review pile. */
function CaughtUp({ onAll }: { onAll: () => void }) {
  return (
    <Panel className="flex flex-col items-center px-6 py-12 text-center">
      <span className="flex size-16 items-center justify-center rounded-full bg-good-wash text-good">
        <CheckIcon className="tick" width="34" height="34" strokeWidth="2.4" />
      </span>
      <h2 className="mt-4 text-figure">All caught up</h2>
      <p className="mt-1 text-aside text-ink-3">A clean page for tomorrow.</p>
      <Button className="mt-5" onClick={onAll}>
        See all transactions
      </Button>
    </Panel>
  );
}

function RowsSkeleton() {
  return (
    <>
      <LedgerHeadings />
      <div className="-mx-4 md:-mx-3">
        <div className="flex h-8 items-center bg-rail px-4 md:rounded-tag md:px-3">
          <Skeleton className="h-3 w-24" />
        </div>
        <div className="divide-y divide-line">
          {Array.from({ length: 9 }, (_, i) => (
            <TransactionRowSkeleton key={i} />
          ))}
        </div>
      </div>
    </>
  );
}

/**
 * Settles a waiting row in place. Beside other rows it leaves its room, so that
 * the amounts stay in line; a phone needs that room for the names.
 */
function MarkReviewed({
  txn,
  still,
  onClick,
}: {
  txn: Txn;
  /** Another was just answered, and the list has yet to move. */
  still: boolean;
  onClick: (keys: boolean) => void;
}) {
  if (!txn.needsReview)
    return (
      <span
        aria-hidden
        className="-mr-2 size-9 shrink-0 max-md:hidden xl:mr-0"
      />
    );
  return (
    <IconButton
      label={`Mark reviewed: ${txn.merchant}`}
      title="Mark reviewed"
      data-mark-reviewed=""
      aria-disabled={still || undefined}
      className="-mr-2 border border-line text-accent-ink xl:mr-0"
      onClick={(event) => {
        // A key press on a button counts no clicks.
        const keys = event.detail === 0;
        if (still && !keys) return;
        // The button goes with the question, so the next one takes the focus.
        const all = [
          ...document.querySelectorAll<HTMLElement>("[data-mark-reviewed]"),
        ];
        const at = all.indexOf(event.currentTarget);
        (all[at + 1] ?? all[at - 1])?.focus({ preventScroll: true });
        onClick(keys);
      }}
    >
      <CheckIcon />
    </IconButton>
  );
}

/** The toolbar and rows where they will be, so nothing moves. */
export function LedgerSkeleton(): ReactNode {
  return (
    <div className={stack} role="status" aria-label="Loading">
      <div className={row}>
        <div className="flex gap-2 max-sm:w-full">
          <Skeleton className="h-11 w-64 rounded-control max-sm:flex-1 md:h-8" />
          <Skeleton className="h-11 w-20 rounded-control md:h-8" />
        </div>
        <div className="flex items-center gap-3 max-sm:w-full max-sm:justify-between">
          <Skeleton className="h-3.5 w-40" />
          <Skeleton className="h-11 w-16 rounded-control md:h-8" />
        </div>
      </div>
      <RowsSkeleton />
    </div>
  );
}

import { RecurringMatch } from "./recurring-match";
// One transaction, beside the list it came from. Every change is saved as it is
// made and can be undone; only a split and a spread wait for a Save, because
// they have to be seen whole first.
import { bankWords, otherWord } from "@/lib/question";
import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { Link } from "@tanstack/react-router";
import { addMonths, spreadAmount } from "@budget-buddy/domain";
import { CategoryField } from "@/components/category-picker";
import { MoneyAmount } from "@/components/money-amount";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  RulesIcon,
} from "@/components/icons";
import { Tag } from "@/components/tag";
import { Button, IconButton, buttonClass } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { Checkbox, TextField } from "@/components/ui/field";
import { KeyHints } from "@/components/ui/kbd";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { fullDate, monthAndYear } from "@/lib/date";
import { fieldText, flowPlace } from "@/lib/money";
import {
  categoryKind,
  noCategory,
  typeNames,
  typeOf,
  typeOptions,
} from "@/lib/txn-type";
import type { LinePayment } from "@budget-buddy/api-client";
import type { Category, Suggestion, Txn, TxnType } from "@/types";
import { Remember } from "../transactions/remember.tsx";
import { SuggestionWords } from "../transactions/suggestion";
import { meta, row, stack, type Status } from "../shared";
import { Venmo } from "./venmo.tsx";
import { partCents, type Part } from "./split.ts";

export interface Detail {
  txn: Txn;
  /** The type was chosen by the user, so it can be handed back. */
  typeChosen: boolean;
  /** The user renamed the merchant, so the bank's name can come back. */
  renamed: boolean;
  /** "Set by you", "From your bank". */
  categoryFrom: string;
  /** The category isn't the bank's, so the bank's can come back. */
  categoryChanged: boolean;
  categoryId: string;
  tags: string[];
  reviewed: boolean;
  /** The Venmo payment it is, or could be. */
  venmo?: LinePayment | null;
  bankText: string;
  /** When the card was used, if the bank says it was another day. */
  boughtOn: string | null;
  /** What else the bank says about who and where. */
  bank?: {
    place: string | null;
    store: string | null;
    website: string | null;
    parties: string[];
  } | null;
  /** The other side of a transfer or refund. */
  links: {
    id: string;
    label: string;
    detail: string;
    cents: number;
    neutral?: boolean;
  }[];
  bill: { name: string; detail: string } | null;
  history: {
    id: string;
    label: string;
    when: string;
    /** It touched other transactions too, which undo would put back with it. */
    shared: boolean;
    undoable: boolean;
  }[];
  /** The saved split, sizes without sign. Null when its parts pull both ways. */
  parts: Part[] | null;
  /** The posted amount differed from a saved split, leaving a flagged part. */
  splitChanged?: boolean;
}

export type Action =
  | { do: "merchant"; value: string | null }
  | { do: "category"; value: string | null }
  | { do: "type"; value: TxnType | null }
  | { do: "tag"; value: string }
  | { do: "note"; value: string }
  | { do: "exclude" }
  | { do: "reviewed"; value: boolean }
  | { do: "answer"; spending: boolean; remember?: boolean }
  | { do: "split"; parts: { category: string; cents: number }[] }
  | { do: "spread"; months: number }
  | { do: "venmo"; paymentId: string | null }
  | { do: "undo"; id: string };

export type DetailProps = Status & {
  /** Null while loading, or when there is nothing to show. */
  detail: Detail | null;
  categories: Category[];
  knownTags: string[];
  onClose: () => void;
  previous?: () => void;
  next?: () => void;
  onLink: (id: string) => void;
  onBills: () => void;
  onUndo: () => void;
  onAction: (action: Action) => void;
  /** Offered once something was set by hand: the same for the rest. */
  offer?: ReactNode;
};

const tabs = ["Details", "Split", "Spread", "History"] as const;
type Tab = (typeof tabs)[number];

/** Keys that jump to a field, by the `data-key` around it. */
const fields = ["c", "t", "n"];

export function TransactionDrawer(p: DetailProps) {
  const body = useRef<HTMLDivElement>(null);
  const [tab, show] = useState<Tab>("Details");
  const d = p.detail;
  const id = d?.txn.id;
  // "Do the same next time", for the row it was ticked on.
  const [ticked, tick] = useState<string>();

  // A new row, or a finished field, hands the keys back to the drawer.
  const rest = () => body.current?.focus({ preventScroll: true });
  useEffect(() => {
    const at = document.activeElement;
    if (id && (!body.current?.contains(at) || at?.matches(":disabled"))) rest();
  }, [id]);
  // A button that removes itself would otherwise drop them on the floor.
  useEffect(() => {
    if (document.activeElement === document.body) rest();
  });

  const jump = (key: string) => {
    if (key === "c" && d?.txn.splits) {
      show("Split");
      requestAnimationFrame(() =>
        body.current
          ?.querySelector<HTMLElement>("fieldset [data-category-field]")
          ?.focus(),
      );
      return;
    }
    show("Details");
    requestAnimationFrame(() =>
      body.current
        ?.querySelector<HTMLElement>(
          `[data-key="${key}"] :is(input, [data-category-field])`,
        )
        ?.focus(),
    );
  };

  function keys(event: React.KeyboardEvent) {
    const target = event.target as HTMLElement;
    const key = event.key.toLowerCase();
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    // The drawer is a dialog, so ask about what is inside it.
    if (event.defaultPrevented || target.closest("input, [data-choices]"))
      return;
    const press = (run: (() => void) | undefined) => {
      event.preventDefault();
      run?.();
    };
    if (key === "j") return press(p.next);
    if (key === "k") return press(p.previous);
    if (!d || event.repeat) return;
    if (key === "z") return press(p.onUndo);
    if (fields.includes(key)) return press(() => jump(key));
    if (key === "x") return press(() => p.onAction({ do: "exclude" }));
    if (d.txn.needsReview && d.txn.suggestion && key === "a")
      return press(() => accept(d.txn.suggestion!, p.onAction));
    if (d.txn.question && (key === "o" || key === "s"))
      return press(() =>
        p.onAction({
          do: "answer",
          spending: key === "s",
          remember: ticked === id,
        }),
      );
    if (
      key === "enter" &&
      !d.reviewed &&
      !d.txn.question &&
      !target.closest("button, a")
    )
      return press(() => p.onAction({ do: "reviewed", value: true }));
  }

  return (
    <Drawer
      open
      onOpenChange={(open) => {
        if (!open) p.onClose();
      }}
      title={d?.txn.merchant ?? "Transaction"}
      description={d && `${fullDate(d.txn.date)} · ${d.txn.account}`}
      initialFocus={body}
    >
      <div
        ref={body}
        tabIndex={-1}
        onKeyDown={keys}
        data-detail={id}
        className={stack + " outline-none"}
      >
        {p.status === "failed" ? (
          <ErrorState title="Couldn’t load this one" onRetry={p.retry}>
            Your data is safe. Check your connection and try again.
          </ErrorState>
        ) : p.status === "empty" ? (
          <EmptyState
            title="This transaction isn’t here"
            actions={<Button onClick={p.onClose}>Back to the list</Button>}
          >
            The bank may have replaced it.
          </EmptyState>
        ) : (
          <>
            <div className="flex min-h-12 items-center justify-between gap-3">
              {d ? (
                <div className="min-w-0">
                  <MoneyAmount
                    cents={d.txn.amountCents}
                    kind="flow"
                    neutral={d.txn.transfer}
                    transfer={d.txn.transfer}
                    size="large"
                  />
                  <p className="text-small break-words text-ink-2">
                    {flowPlace(d.txn)}
                  </p>
                </div>
              ) : (
                <Skeleton className="h-10 w-36" />
              )}
              <div className="flex shrink-0 gap-1">
                <IconButton
                  label="Previous transaction"
                  disabled={!p.previous}
                  onClick={p.previous}
                  className="disabled:opacity-35"
                >
                  <ChevronLeftIcon />
                </IconButton>
                <IconButton
                  label="Next transaction"
                  disabled={!p.next}
                  onClick={p.next}
                  className="disabled:opacity-35"
                >
                  <ChevronRightIcon />
                </IconButton>
              </div>
            </div>
            {d ? (
              <>
                <States txn={d.txn} splitChanged={d.splitChanged} />
                {d.splitChanged && (
                  <div className="grid gap-2 rounded-panel bg-accent-wash p-3">
                    <p className="font-medium">
                      The bank amount changed after you split this. Check the
                      parts and save them again.
                    </p>
                    <Button onClick={() => show("Split")}>Review split</Button>
                  </div>
                )}
                {(d.txn.needsReview || d.txn.question) && (
                  <Question
                    d={d}
                    act={p.onAction}
                    remember={ticked === id}
                    onRemember={(on) => tick(on ? id : undefined)}
                  />
                )}
                {d.venmo && (
                  <Venmo
                    key={`venmo ${d.txn.id}`}
                    venmo={d.venmo}
                    onOpen={p.onLink}
                    onChoose={(paymentId) =>
                      p.onAction({ do: "venmo", paymentId })
                    }
                  />
                )}
                <div aria-live="polite" className="empty:hidden">
                  {p.offer}
                </div>
                <SegmentedControl
                  label="Transaction tools"
                  value={tab}
                  onChange={show}
                  options={tabs.map((t) => ({ label: t, value: t }))}
                  className="flex"
                />
                {/* Keyed, so that drafts never cross from one row to another. */}
                <div key={d.txn.id} className={stack}>
                  {tab === "Details" && (
                    <Details
                      {...p}
                      d={d}
                      rest={rest}
                      onEditSplit={() => show("Split")}
                    />
                  )}
                  {tab === "Split" && <Split {...p} d={d} />}
                  {tab === "Spread" && <Spread {...p} d={d} />}
                  {tab === "History" && <History {...p} d={d} />}
                </div>
                <KeyHints
                  className="pt-2"
                  hints={[
                    { keys: ["J", "K"], action: "next, previous" },
                    { keys: ["C"], action: "category" },
                    { keys: ["T"], action: "tag" },
                    { keys: ["N"], action: "note" },
                    { keys: ["X"], action: "leave out" },
                    { keys: ["Z"], action: "undo" },
                  ]}
                />
              </>
            ) : (
              <div className={stack} role="status" aria-label="Loading">
                <Skeleton className="h-12" />
                {Array.from({ length: 5 }, (_, i) => (
                  <Skeleton key={i} className="h-16" />
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </Drawer>
  );
}

function States({ txn, splitChanged }: { txn: Txn; splitChanged?: boolean }) {
  const states = [
    txn.pending && "Pending",
    (txn.needsReview || splitChanged) && "To review",
    txn.transfer && "Transfer",
    txn.refund && "Refund",
    txn.income && "Income",
    txn.excluded && "Left out of totals",
    txn.splits && "Split",
    txn.spreadMonths && `Spread over ${txn.spreadMonths} months`,
    txn.currency,
  ].filter((s): s is string => !!s);
  return states.length ? (
    <div className="flex flex-wrap gap-1.5">
      {states.map((s) => (
        <Tag key={s} tone={s === "To review" ? "accent" : "neutral"}>
          {s}
        </Tag>
      ))}
    </div>
  ) : null;
}

const accept = (suggestion: Suggestion, act: DetailProps["onAction"]) =>
  act({ do: "category", value: suggestion.category.id });

/** The same question the review queue asks, answered in place. */
function Question({
  d,
  act,
  remember,
  onRemember,
}: {
  d: Detail;
  act: DetailProps["onAction"];
  remember: boolean;
  onRemember: (on: boolean) => void;
}) {
  const words = bankWords(d.txn.merchant, d.bankText, d.bank?.parties);
  const { suggestion } = d.txn;
  if (suggestion && !d.txn.question)
    return (
      <div className="grid gap-2 rounded-panel bg-accent-wash p-3">
        <p className="text-ink-2">
          <SuggestionWords {...suggestion} now={typeOf(d.txn)} />
        </p>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="primary" onClick={() => accept(suggestion, act)}>
            Accept
          </Button>
          <Button onClick={() => act({ do: "reviewed", value: true })}>
            Keep as is
          </Button>
        </div>
      </div>
    );
  if (!d.txn.question)
    return (
      <Button
        variant="primary"
        onClick={() => act({ do: "reviewed", value: true })}
      >
        Mark reviewed
      </Button>
    );
  return (
    <div className="grid gap-2 rounded-panel bg-accent-wash p-3">
      <p className="font-medium">
        {d.txn.amountCents > 0
          ? "Is this from your own account, or someone paying you?"
          : "Is this spending, or money moving between your own accounts?"}
      </p>
      {words && (
        <p className="text-small break-words text-ink-2">
          Bank’s text: {words}
        </p>
      )}
      <Remember txn={d.txn} checked={remember} onChange={onRemember} />
      <div className="grid grid-cols-2 gap-2">
        <Button
          onClick={() => act({ do: "answer", spending: false, remember })}
        >
          Own account
        </Button>
        <Button onClick={() => act({ do: "answer", spending: true, remember })}>
          {otherWord(d.txn.amountCents)}
        </Button>
      </div>
    </div>
  );
}

/** A text field that saves when you leave it or press Enter. */
function Commit({
  value,
  onCommit,
  done,
  ...props
}: Omit<ComponentProps<typeof TextField>, "value" | "onChange"> & {
  value: string;
  onCommit: (value: string) => void;
  done: () => void;
}) {
  const [draft, type] = useState<string>();
  const latest = useRef({ draft, value, onCommit });
  latest.current = { draft, value, onCommit };
  const commit = () => {
    const { draft, value, onCommit } = latest.current;
    if (draft === undefined) return;
    latest.current.draft = undefined;
    type(undefined);
    if (draft.trim() !== value) onCommit(draft.trim());
  };
  // Closing the drawer, or stepping on, keeps what was typed.
  useEffect(() => commit, []);
  return (
    <TextField
      {...props}
      value={draft ?? value}
      autoComplete="off"
      onChange={(e) => type(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        commit();
        done();
      }}
    />
  );
}

/** A quiet line under a field: where the value came from, and the way back. */
function Under({ children }: { children: ReactNode }) {
  return (
    <div className="-mt-3 flex flex-wrap items-center justify-between gap-x-3 text-small text-ink-3">
      {children}
    </div>
  );
}

const linkButton = "-mr-3";

function Details(
  p: DetailProps & { d: Detail; rest: () => void; onEditSplit: () => void },
) {
  const { d, onAction: act } = p;
  const type = typeOf(d.txn);
  const { category } = d.txn;
  const misfit = category && category.type !== type;
  return (
    <>
      <Commit
        label="Merchant"
        value={d.txn.merchant}
        done={p.rest}
        onCommit={(value) => value && act({ do: "merchant", value })}
      />
      {d.renamed && (
        <Under>
          <span>Renamed by you</span>
          <Button
            size="sm"
            variant="quiet"
            className={linkButton}
            onClick={() => act({ do: "merchant", value: null })}
          >
            Use the bank’s name
          </Button>
        </Under>
      )}
      <div className="flex flex-col gap-1">
        <span aria-hidden="true" className="text-small font-medium text-ink-2">
          Type
        </span>
        <SegmentedControl
          label="Type"
          value={type}
          options={typeOptions}
          onChange={(value) => act({ do: "type", value })}
          className="flex"
        />
      </div>
      {(d.typeChosen || d.txn.refund) && (
        <Under>
          <span>
            {d.typeChosen
              ? "Set by you"
              : "A refund, so it takes back some spending"}
          </span>
          <Button
            size="sm"
            variant="quiet"
            className={linkButton}
            onClick={() =>
              act({ do: "type", value: d.typeChosen ? null : "regular" })
            }
          >
            {d.typeChosen ? "Work it out for me" : "Not a refund"}
          </Button>
        </Under>
      )}
      {d.txn.splits ? (
        <div className="flex flex-col gap-1">
          <span className="text-small font-medium text-ink-2">Category</span>
          <div className="flex min-h-11 items-center justify-between gap-3 rounded-control border border-line bg-sunken px-3 md:min-h-10">
            <span className="min-w-0 truncate text-ink-2">
              {d.txn.splits
                .map((part) => part.category?.name ?? noCategory(type))
                .join(", ")}
            </span>
            <Button
              size="sm"
              variant="quiet"
              className={linkButton}
              onClick={p.onEditSplit}
            >
              Edit split
            </Button>
          </div>
          <p className="text-small text-ink-3">
            Split into {d.txn.splits.length}{" "}
            {d.txn.splits.length === 1 ? "part" : "parts"}
          </p>
        </div>
      ) : (
        <>
          <div data-key="c">
            <CategoryField
              label={type === "transfer" ? "Category (optional)" : "Category"}
              category={category}
              placeholder={
                type === "transfer" ? noCategory(type) : "Choose a category"
              }
              categories={p.categories}
              type={type}
              rest="ask"
              onPick={(c) => act({ do: "category", value: c.id })}
              error={
                misfit
                  ? `${categoryKind(category)}. Pick another, or change the type.`
                  : undefined
              }
            />
          </div>
          <Under>
            <span>{category || type !== "transfer" ? d.categoryFrom : ""}</span>
            {d.categoryChanged && (
              <Button
                size="sm"
                variant="quiet"
                className={linkButton}
                onClick={() => act({ do: "category", value: null })}
              >
                Use the bank’s category
              </Button>
            )}
          </Under>
        </>
      )}
      <div data-key="t" className="grid gap-2">
        <Commit
          label="Add a tag"
          value=""
          list="known-tags"
          done={p.rest}
          onCommit={(value) => {
            const has = d.tags.some(
              (t) => t.toLowerCase() === value.toLowerCase(),
            );
            if (value && !has) act({ do: "tag", value });
          }}
        />
        <datalist id="known-tags">
          {p.knownTags
            .filter((t) => !d.tags.includes(t))
            .map((t) => (
              <option key={t} value={t} />
            ))}
        </datalist>
        {d.tags.length > 0 && (
          <ul aria-label="Tags" className="flex flex-wrap gap-2">
            {d.tags.map((tag) => (
              <li key={tag}>
                <Button
                  size="sm"
                  aria-label={`Remove tag ${tag}`}
                  onClick={() => act({ do: "tag", value: tag })}
                >
                  {tag}
                  <CloseIcon className="size-4 text-ink-3" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {!d.bill && !d.txn.pending && !d.txn.transfer && (
        <RecurringMatch key={d.txn.id} txn={d.txn} />
      )}
      <div data-key="n">
        <Commit
          label="Note"
          value={d.txn.note ?? ""}
          done={p.rest}
          onCommit={(value) => act({ do: "note", value })}
        />
      </div>
      <div className="flex flex-wrap gap-x-6">
        <Checkbox
          label="Leave out of totals"
          checked={!!d.txn.excluded}
          onChange={() => act({ do: "exclude" })}
        />
        <Checkbox
          label="Reviewed"
          checked={d.reviewed}
          onChange={(value) => act({ do: "reviewed", value })}
        />
      </div>
      <Link
        to="/rules"
        search={{ from: d.txn.id }}
        className={`${buttonClass({ size: "sm" })} justify-self-start`}
      >
        <RulesIcon width="16" height="16" />
        Always do this
      </Link>
      {(d.links.length > 0 || d.bill) && (
        <ul className="divide-y divide-line border-y border-line">
          {d.links.map((link) => (
            <li key={link.id}>
              <button
                type="button"
                onClick={() => p.onLink(link.id)}
                className="flex min-h-14 w-full items-center justify-between gap-3 text-left hover:bg-hover"
              >
                <span className="min-w-0">
                  <span className="block font-medium">{link.label}</span>
                  <span className={meta + " block break-words"}>
                    {link.detail}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <MoneyAmount
                    cents={link.cents}
                    kind="flow"
                    neutral={link.neutral}
                    transfer={link.neutral}
                  />
                  <ChevronRightIcon className="text-ink-3" />
                </span>
              </button>
            </li>
          ))}
          {d.bill && (
            <li>
              <button
                type="button"
                onClick={p.onBills}
                className="flex min-h-14 w-full items-center justify-between gap-3 text-left hover:bg-hover"
              >
                <span className="min-w-0">
                  <span className="block font-medium break-words">
                    {d.bill.name}
                  </span>
                  <span className={meta + " block"}>{d.bill.detail}</span>
                </span>
                <ChevronRightIcon className="shrink-0 text-ink-3" />
              </button>
            </li>
          )}
        </ul>
      )}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-small">
        <dt className="text-ink-3">Bank’s text</dt>
        <dd className="min-w-0 break-words">{d.bankText}</dd>
        {bankFacts(d.bank).map(([term, words]) => (
          <Fragment key={term}>
            <dt className="text-ink-3">{term}</dt>
            <dd className="min-w-0 break-words">{words}</dd>
          </Fragment>
        ))}
        <dt className="text-ink-3">Account</dt>
        <dd className="min-w-0 break-words">{d.txn.account}</dd>
        {d.boughtOn && (
          <>
            <dt className="text-ink-3">Bought</dt>
            <dd>{fullDate(d.boughtOn)}</dd>
          </>
        )}
        <dt className="text-ink-3">
          {d.txn.pending ? "Pending since" : "Posted"}
        </dt>
        <dd>{fullDate(d.txn.date)}</dd>
      </dl>
    </>
  );
}

const bankFacts = (bank: Detail["bank"]) =>
  (
    [
      ["Where", bank?.place],
      ["Store", bank?.store],
      ["Website", bank?.website],
      ["Also named", bank?.parties.join(", ")],
    ] as const
  ).filter(([, words]) => words);

function Split(p: DetailProps & { d: Detail }) {
  const { d, onAction: act } = p;
  const total = Math.abs(d.txn.amountCents);
  // The parts count as the whole does.
  const type = typeOf(d.txn);
  const byId = (id: string) => p.categories.find((c) => c.id === id) ?? null;
  const fits = (id: string) => (byId(id)?.type ?? type) === type;
  const blank: Part = { category: "", text: "", percent: false };
  const saved = d.parts?.length ? d.parts : null;
  const starting = saved ?? [
    { ...blank, category: fits(d.categoryId) ? d.categoryId : "" },
    blank,
  ];
  // Until something is typed, the parts are whatever is saved.
  const [draft, split] = useState<Part[]>();
  const parts = draft ?? starting;
  const amounts = partCents(parts, total);
  const left = total - amounts.reduce<number>((sum, n) => sum + (n ?? 0), 0);
  const ready = left === 0 && amounts.every((n) => n !== null && n > 0);
  const filed = parts.every((part) => fits(part.category));
  if (!total) return <p className={meta}>There is nothing here to split.</p>;
  if (d.parts === null)
    return (
      <>
        <p className={meta}>
          These parts pull in both directions, so they can’t be edited here.
        </p>
        <Button onClick={() => act({ do: "split", parts: [] })}>
          Remove split
        </Button>
      </>
    );
  return (
    <>
      <div
        role="status"
        className={
          row +
          " sticky -top-1 z-10 rounded-control px-3 py-2 " +
          (left < 0 ? "bg-over-wash" : ready ? "bg-good-wash" : "bg-sunken")
        }
      >
        <span className="font-medium">
          {left < 0 ? "Over by" : ready ? "All assigned" : "Left to assign"}
        </span>
        <MoneyAmount cents={Math.abs(left)} size="figure" />
      </div>
      {parts.map((part, i) => {
        const update = (change: Partial<Part>) =>
          split(
            parts.map((item, j) => (i === j ? { ...item, ...change } : item)),
          );
        const rest = left + (amounts[i] ?? 0);
        const category = byId(part.category);
        return (
          <fieldset key={i} className="grid gap-2 border-t border-line pt-3">
            <legend className="sr-only">Part {i + 1}</legend>
            {part.flagged && (
              <p className="text-small font-medium text-accent-ink">
                Added for the difference when the bank amount changed
              </p>
            )}
            <CategoryField
              label={`Part ${i + 1} category`}
              category={category}
              placeholder={noCategory(type)}
              categories={p.categories}
              type={type}
              onPick={(c) => update({ category: c.id })}
              none={{
                label: noCategory(type),
                onPick: () => update({ category: "" }),
              }}
              error={
                category && category.type !== type
                  ? `${categoryKind(category)}. Pick another.`
                  : undefined
              }
            />
            <div className="flex items-end gap-2">
              <TextField
                inputMode="decimal"
                autoComplete="off"
                className="tabular"
                label={part.percent ? "Percent" : "Amount"}
                prefix={part.percent ? undefined : "$"}
                value={part.text}
                onChange={(e) => update({ text: e.target.value })}
              />
              <Button
                aria-label={
                  part.percent
                    ? `Part ${i + 1} as an amount`
                    : `Part ${i + 1} as a percentage`
                }
                onClick={() => update({ percent: !part.percent, text: "" })}
              >
                {part.percent ? "$" : "%"}
              </Button>
            </div>
            <div className={row}>
              <span className={meta}>
                {part.percent && amounts[i] != null && (
                  <MoneyAmount cents={amounts[i]} />
                )}
              </span>
              <span className="flex gap-1">
                <Button
                  size="sm"
                  variant="quiet"
                  disabled={left === 0 || rest <= 0}
                  onClick={() =>
                    update({ percent: false, text: fieldText(rest) })
                  }
                >
                  The rest goes here
                </Button>
                {parts.length > 2 && (
                  <IconButton
                    label={`Remove part ${i + 1}`}
                    onClick={() => split(parts.filter((_, j) => j !== i))}
                  >
                    <CloseIcon />
                  </IconButton>
                )}
              </span>
            </div>
          </fieldset>
        );
      })}
      <Button onClick={() => split([...parts, blank])}>Add a part</Button>
      <p className={meta}>
        Every part counts as {typeNames[type]}. Change the type under Details.
      </p>
      <Button
        variant="primary"
        disabled={!ready || !filed || (!draft && !d.splitChanged)}
        onClick={() => {
          act({
            do: "split",
            parts: parts.map((part, i) => ({
              category: part.category,
              cents: amounts[i]! * Math.sign(d.txn.amountCents),
            })),
          });
          split(undefined);
        }}
      >
        Save split
      </Button>
      {saved && (
        <Button
          variant="quiet"
          onClick={() => {
            act({ do: "split", parts: [] });
            split(undefined);
          }}
        >
          Remove split
        </Button>
      )}
    </>
  );
}

function Spread(p: DetailProps & { d: Detail }) {
  const { d } = p;
  const now = d.txn.spreadMonths ?? 1;
  const [choice, choose] = useState<string>();
  const months = Number(choice ?? (now > 1 ? now : 3));
  // Each part of a split is spread on its own, as the budgets count it.
  const shares = (d.txn.splits ?? [d.txn]).map((part) =>
    spreadAmount(part.amountCents, months),
  );
  const first = d.txn.date.slice(0, 7);
  return (
    <>
      <p className={meta}>
        Count this a little each month in budgets, instead of all at once.
      </p>
      <SegmentedControl
        label="Months"
        value={String(months)}
        onChange={choose}
        options={[1, 3, 6, 12].map((n) => ({
          value: String(n),
          label: n === 1 ? "Off" : `${n} months`,
        }))}
        className="flex"
      />
      <ul aria-label="What lands when" className="divide-y divide-line">
        {Array.from({ length: months }, (_, i) => (
          <li key={i} className="flex justify-between gap-3 py-2">
            <span>{monthAndYear(addMonths(first, i))}</span>
            <MoneyAmount
              kind="flow"
              neutral={d.txn.transfer}
              cents={shares.reduce((sum, share) => sum + share[i]!, 0)}
            />
          </li>
        ))}
      </ul>
      {(months > 1 || now > 1) && (
        <Button
          variant="primary"
          disabled={months === now}
          onClick={() => p.onAction({ do: "spread", months })}
        >
          {months === 1
            ? "Stop spreading"
            : months === now
              ? `Spread over ${months} months`
              : `Spread it over ${months} months`}
        </Button>
      )}
    </>
  );
}

function History(p: DetailProps & { d: Detail }) {
  if (!p.d.history.length)
    return (
      <p className={meta}>No changes yet. It’s just as the bank sent it.</p>
    );
  return (
    <ul aria-label="Changes" className="divide-y divide-line">
      {p.d.history.map((change) => (
        <li key={change.id} className="flex items-start gap-3 py-3">
          <div className="min-w-0 flex-1">
            <p className="break-words">{change.label}</p>
            <p className="text-small text-ink-3">
              {change.when}
              {change.shared && " · changed with other transactions"}
            </p>
          </div>
          {change.undoable && (
            <Button
              size="sm"
              aria-label={`${change.shared ? "Undo for all" : "Undo"}: ${change.label}`}
              onClick={() => p.onAction({ do: "undo", id: change.id })}
            >
              {change.shared ? "Undo for all" : "Undo"}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

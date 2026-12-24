// Writing a rule: when this, do that, and what it would change, as you type.
import { useState, type ReactNode } from "react";
import { CloseIcon, PlusIcon } from "@/components/icons";
import { CategoryField } from "@/components/category-picker";
import { Button, IconButton } from "@/components/ui/button";
import { MoneyField, Select, Switch, TextField } from "@/components/ui/field";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { typeNames } from "@/lib/txn-type";
import { cn } from "@/lib/utils";
import type { Category, TxnType } from "@/types";
import { PreviewList, PreviewSkeleton, times } from "./preview.tsx";
import {
  ACTIONS,
  FIELDS,
  HOWS,
  newAction,
  newCondition,
  withAction,
  writeDraft,
  type ActionKind,
  type ActionRow,
  type ConditionRow,
  type Draft,
  type Names,
  type Preview,
} from "./words.ts";

type Named = { id: string; name: string };
export interface Choices {
  categories: Category[];
  accounts: Named[];
  tags: Named[];
}
const options = (rows: Named[]) =>
  rows.map((row) => ({ value: row.id, label: row.name }));
/** A select cannot show an empty value, so nothing chosen yet has a name. */
const NONE = "";

function Part({
  title,
  children,
  aside,
}: {
  title: string;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <fieldset className="grid min-w-0 gap-3">
      <div className="flex min-h-9 items-center justify-between gap-3">
        <legend className="float-left text-heading">{title}</legend>
        {aside}
      </div>
      {children}
    </fieldset>
  );
}

function RowFrame({
  children,
  onRemove,
  label,
}: {
  children: ReactNode;
  onRemove?: () => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="flex items-start gap-1">
      <div className="grid min-w-0 flex-1 gap-2">{children}</div>
      {onRemove && (
        <IconButton
          label={`Remove ${label.toLowerCase()}`}
          onClick={onRemove}
          className="-mr-2"
        >
          <CloseIcon />
        </IconButton>
      )}
    </div>
  );
}

function ConditionFields({
  row,
  accounts,
  onChange,
}: {
  row: ConditionRow;
  accounts: Named[];
  onChange: (row: ConditionRow) => void;
}) {
  const texts = ["merchant", "description", "note"].includes(row.field);
  const how = row.how.replace("not:", "");
  return (
    <>
      <div
        className={cn("grid gap-2", row.field !== "direction" && "grid-cols-2")}
      >
        <Select
          hideLabel
          label="Look at"
          value={row.field}
          options={FIELDS}
          onChange={(field) => {
            const next = newCondition(field);
            const kept =
              texts && ["merchant", "description", "note"].includes(field);
            onChange({
              ...next,
              key: row.key,
              ...(kept && { how: row.how, text: row.text }),
            });
          }}
        />
        {row.field !== "direction" && (
          <Select
            hideLabel
            label="Compare"
            value={row.how}
            options={HOWS[row.field]}
            onChange={(next) => onChange({ ...row, how: next })}
          />
        )}
      </div>
      {texts ? (
        <TextField
          hideLabel
          label={how === "matches" ? "Pattern" : "Text to look for"}
          placeholder={
            how === "matches"
              ? "^coffee|espresso"
              : row.field === "note"
                ? "birthday"
                : "Corner Coffee"
          }
          autoComplete="off"
          spellCheck={false}
          maxLength={500}
          value={row.text}
          onChange={(e) => onChange({ ...row, text: e.target.value })}
        />
      ) : row.field === "amount" ? (
        <div className={cn("grid gap-2", how === "between" && "grid-cols-2")}>
          {how !== "most" && (
            <MoneyField
              hideLabel
              key={`low${how}`}
              label={how === "between" ? "From" : "Amount"}
              defaultCents={row.low ?? undefined}
              onCents={(low) => onChange({ ...row, low })}
            />
          )}
          {(how === "most" || how === "between") && (
            <MoneyField
              hideLabel
              key={`high${how}`}
              label={how === "between" ? "To" : "Amount"}
              defaultCents={row.high ?? undefined}
              onCents={(high) => onChange({ ...row, high })}
            />
          )}
        </div>
      ) : (
        <Select
          hideLabel
          label="Value"
          value={row.text}
          options={
            row.field === "direction"
              ? [
                  { value: "out", label: "Money going out" },
                  { value: "in", label: "Money coming in" },
                ]
              : row.field === "type"
                ? [
                    { value: "regular", label: "Spending" },
                    { value: "income", label: "Income" },
                    { value: "transfer", label: "A transfer" },
                  ]
                : [
                    ...(row.text
                      ? []
                      : [{ value: NONE, label: "Choose an account" }]),
                    ...options(accounts),
                  ]
          }
          onChange={(text) => onChange({ ...row, text })}
        />
      )}
    </>
  );
}

function TagChoice({
  chosen,
  tags,
  onChange,
  onCreate,
}: {
  chosen: string[];
  tags: Named[];
  onChange: (ids: string[]) => void;
  onCreate: (name: string) => Promise<string | null>;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  async function add() {
    const wanted = name.trim();
    if (!wanted || busy) return;
    const known = tags.find(
      (t) => t.name.toLowerCase() === wanted.toLowerCase(),
    );
    setBusy(true);
    const id = known?.id ?? (await onCreate(wanted));
    setBusy(false);
    if (!id) return;
    setName("");
    if (!chosen.includes(id)) onChange([...chosen, id]);
  }
  return (
    <>
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {tags.map((tag) => {
            const on = chosen.includes(tag.id);
            return (
              <button
                key={tag.id}
                type="button"
                aria-pressed={on}
                onClick={() =>
                  onChange(
                    on
                      ? chosen.filter((id) => id !== tag.id)
                      : [...chosen, tag.id],
                  )
                }
                className={cn(
                  "min-h-11 max-w-full truncate rounded-full border px-3.5 text-small font-medium md:min-h-8",
                  on
                    ? "border-accent-ink bg-accent-wash text-accent-ink"
                    : "border-control text-ink-2 hover:bg-sunken",
                )}
              >
                {tag.name}
              </button>
            );
          })}
        </div>
      )}
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">
          <TextField
            hideLabel
            label="New tag"
            placeholder="New tag"
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              void add();
            }}
          />
        </div>
        <Button disabled={!name.trim() || busy} onClick={() => void add()}>
          Add
        </Button>
      </div>
    </>
  );
}

function ActionFields({
  row,
  type,
  choices,
  kinds,
  onChange,
  onType,
  onCreateTag,
}: {
  row: ActionRow;
  /** What the rule makes them count as, if it does. */
  type?: TxnType;
  choices: Choices;
  /** Those no other row uses. */
  kinds: typeof ACTIONS;
  onChange: (row: ActionRow) => void;
  /** A category of another type was picked, and its type with it. */
  onType: (category: Category) => void;
  onCreateTag: (name: string) => Promise<string | null>;
}) {
  const category = choices.categories.find((c) => c.id === row.text) ?? null;
  const pick = (list: { value: string; label: string }[], label: string) => (
    <Select
      hideLabel
      label={label}
      value={row.text}
      options={list}
      onChange={(text) => onChange({ ...row, text })}
    />
  );
  const beside = row.kind !== "tags" && row.kind !== "note";
  return (
    <>
      <div className={cn("grid gap-2", beside && "grid-cols-2")}>
        <Select
          hideLabel
          label="Do this"
          value={row.kind}
          options={kinds}
          onChange={(kind) => onChange({ ...newAction(kind), key: row.key })}
        />
        {row.kind === "category" && (
          <CategoryField
            hideLabel
            label="Category"
            category={category}
            placeholder="Choose one"
            categories={choices.categories}
            type={type}
            rest="ask"
            onPick={(c) =>
              type && c.type !== type
                ? onType(c)
                : onChange({ ...row, text: c.id })
            }
          />
        )}
        {row.kind === "type" &&
          pick(
            [
              { value: "regular", label: "Spending" },
              { value: "income", label: "Income" },
              { value: "transfer", label: "A transfer" },
            ],
            "Type",
          )}
        {row.kind === "totals" &&
          pick(
            [
              { value: "out", label: "Leave it out" },
              { value: "in", label: "Keep it in" },
            ],
            "Totals",
          )}
        {row.kind === "review" &&
          pick(
            [
              { value: "done", label: "Mark reviewed" },
              { value: "waiting", label: "Leave unreviewed" },
            ],
            "To Review",
          )}
        {row.kind === "merchant" && (
          <TextField
            hideLabel
            label="New name"
            placeholder="New name"
            maxLength={500}
            value={row.text}
            onChange={(e) => onChange({ ...row, text: e.target.value })}
          />
        )}
      </div>
      {row.kind === "category" && category && !type && (
        <p className="text-small text-ink-3">
          Only for those that already count as{" "}
          {typeNames[category.type].toLowerCase()}. Add “Count as” to change
          that too.
        </p>
      )}
      {row.kind === "note" && (
        <TextField
          hideLabel
          label="Note"
          placeholder="What to remember"
          maxLength={1000}
          value={row.text}
          onChange={(e) => onChange({ ...row, text: e.target.value })}
        />
      )}
      {row.kind === "tags" && (
        <TagChoice
          chosen={row.tags}
          tags={choices.tags}
          onChange={(tags) => onChange({ ...row, tags })}
          onCreate={onCreateTag}
        />
      )}
    </>
  );
}

const replace = <T extends { key: number }>(rows: T[], next: T) =>
  rows.map((row) => (row.key === next.key ? next : row));

export function RuleEditor({
  draft,
  enabled,
  onChange,
  choices,
  names,
  preview,
  problem,
  looking,
  onCreateTag,
  onSave,
  onDelete,
}: {
  draft: Draft;
  /** False for a rule that is off: it is saved, never applied. */
  enabled: boolean;
  onChange: (draft: Draft) => void;
  choices: Choices;
  names: Names;
  preview?: Preview;
  /** Why the server cannot use the rule as it stands. */
  problem?: string;
  /** The preview shown is of an earlier draft. */
  looking: boolean;
  onCreateTag: (name: string) => Promise<string | null>;
  onSave: (history: boolean) => void;
  /** For a rule that is already there. */
  onDelete?: () => void;
}) {
  const written = writeDraft(draft);
  const ready = written.complete && !problem && !looking && !!preview;
  const change = ready && enabled ? preview.count : 0;
  const unused = ACTIONS.filter(
    ({ value }) => !draft.actions.some((row) => row.kind === value),
  );
  const countAs = draft.actions.find((row) => row.kind === "type")?.text as
    TxnType | undefined;
  const act = (next: ActionRow) =>
    onChange({
      ...draft,
      actions: withAction(
        draft.actions,
        next,
        (id) => choices.categories.find((c) => c.id === id)?.type,
      ),
    });
  const nth = (label: string, i: number, all: unknown[]) =>
    all.length > 1 ? `${label} ${i + 1}` : label;
  return (
    <form
      // Moves notices out of the way of what is asked at the bottom.
      data-detail="rule"
      className="grid min-w-0 gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        // Enter saves only when there is no question left to answer.
        if (ready && !change) onSave(false);
      }}
    >
      <Part
        title="When"
        aside={
          draft.conditions.length > 1 && (
            <SegmentedControl
              label="How conditions combine"
              value={draft.any ? "any" : "all"}
              onChange={(value) => onChange({ ...draft, any: value === "any" })}
              options={[
                { value: "all", label: "All hold" },
                { value: "any", label: "Any holds" },
              ]}
            />
          )
        }
      >
        {draft.conditions.map((row, i, all) => (
          <RowFrame
            key={row.key}
            label={nth("Condition", i, all)}
            onRemove={
              all.length > 1
                ? () =>
                    onChange({
                      ...draft,
                      conditions: all.filter((c) => c !== row),
                    })
                : undefined
            }
          >
            <ConditionFields
              row={row}
              accounts={choices.accounts}
              onChange={(next) =>
                onChange({ ...draft, conditions: replace(all, next) })
              }
            />
          </RowFrame>
        ))}
        {draft.conditions.length < 20 && (
          <Button
            size="sm"
            variant="quiet"
            className="-ml-2 justify-self-start"
            onClick={() =>
              onChange({
                ...draft,
                conditions: [
                  ...draft.conditions,
                  newCondition(
                    draft.conditions.some((c) => c.field === "amount")
                      ? "merchant"
                      : "amount",
                  ),
                ],
              })
            }
          >
            <PlusIcon /> Another condition
          </Button>
        )}
      </Part>
      <Part title="Do this">
        {draft.actions.map((row, i, all) => (
          <RowFrame
            key={row.key}
            label={nth("Action", i, all)}
            onRemove={
              all.length > 1
                ? () =>
                    onChange({
                      ...draft,
                      actions: all.filter((a) => a !== row),
                    })
                : undefined
            }
          >
            <ActionFields
              row={row}
              choices={choices}
              kinds={ACTIONS.filter(
                ({ value }) =>
                  value === row.kind || unused.some((u) => u.value === value),
              )}
              type={countAs}
              onChange={act}
              onType={(category) =>
                onChange({
                  ...draft,
                  actions: all.map((a) =>
                    a === row
                      ? { ...a, text: category.id }
                      : a.kind === "type"
                        ? { ...a, text: category.type }
                        : a,
                  ),
                })
              }
              onCreateTag={onCreateTag}
            />
          </RowFrame>
        ))}
        {unused.length > 0 && (
          <Button
            size="sm"
            variant="quiet"
            className="-ml-2 justify-self-start"
            onClick={() =>
              act(newAction(unused[0]!.value satisfies ActionKind))
            }
          >
            <PlusIcon /> Also do this
          </Button>
        )}
        <Switch
          label="Skip the rules below"
          hint="When this one matches, the rest don’t run"
          checked={draft.stop}
          onChange={(stop) => onChange({ ...draft, stop })}
        />
      </Part>
      <section aria-label="Preview" className="border-t border-line pt-5">
        {problem ? (
          <p role="alert" className="text-small text-over">
            {problem}
          </p>
        ) : !written.conditions ? (
          <p className="text-body text-ink-2">
            Say what to look for, and what it matches shows here.
          </p>
        ) : preview ? (
          <PreviewList
            preview={preview}
            names={names}
            stale={looking}
            undecided={!Object.keys(written.actions).length}
          />
        ) : (
          <PreviewSkeleton />
        )}
      </section>
      {onDelete && (
        <Button
          variant="danger"
          className="justify-self-start"
          onClick={onDelete}
        >
          Delete this rule
        </Button>
      )}
      <div className="sticky -bottom-6 -mx-5 -mb-6 grid gap-3 border-t border-line bg-raised px-5 pt-4 pb-6">
        {change > 0 ? (
          <>
            <p className="text-small text-ink-2">
              Also change {times(change)} already here?
            </p>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="primary" onClick={() => onSave(true)}>
                Save and update
              </Button>
              <Button onClick={() => onSave(false)}>Only new ones</Button>
            </div>
          </>
        ) : (
          <Button type="submit" variant="primary" disabled={!ready}>
            Save rule
          </Button>
        )}
      </div>
    </form>
  );
}

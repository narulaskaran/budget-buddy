// Rules in words, and the same rules as the editor's rows. Both directions of
// the second are here, so that opening a rule and saving it changes nothing.
import type {
  Rule,
  RuleActions as Actions,
  RuleCondition as Condition,
  RuleConditions as Conditions,
  RulePreview as Preview,
  RuleSample as Sample,
} from "@budget-buddy/api-client";
import { formatMoney } from "@/lib/money";
import { noCategory, readType, typeNames } from "@/lib/txn-type";
import type { TxnType } from "@/types";

export type { Actions, Condition, Conditions, Preview, Rule, Sample };

/** The names behind the ids a rule holds. */
export interface Names {
  category: (id: string) => string | undefined;
  account: (id: string) => string | undefined;
  tag: (id: string) => string | undefined;
}

/** A piece of a sentence. `category` is drawn as its chip. */
export type Piece =
  { text: string; strong?: boolean } | { category: string; name: string };

const GONE = "something deleted";
const plain = (text: string): Piece => ({ text });
const strong = (text: string): Piece => ({ text, strong: true });
const dollars = (cents: number) => formatMoney(cents, "balance", "auto");

export const listOf = (conditions: Conditions): Condition[] =>
  "any" in conditions ? conditions.any : conditions.all;

const TYPE_WORDS: Record<string, string> = {
  regular: "spending",
  income: "income",
  transfer: "a transfer",
};
const SUBJECTS: Record<string, string> = {
  merchant: "the merchant",
  description: "the bank’s text",
  note: "the note",
};
const COMPARE: Record<string, [is: string, not: string]> = {
  eq: ["is", "isn’t"],
  contains: ["contains", "doesn’t contain"],
  startsWith: ["starts with", "doesn’t start with"],
  matches: ["matches the pattern", "doesn’t match the pattern"],
};

function conditionPieces(c: Condition, names: Names): Piece[] {
  const not = !!c.not;
  const value = c.value;
  if (c.field === "amount") {
    const range =
      typeof value === "object"
        ? value
        : { minCents: Number(value), maxCents: Number(value) };
    const { minCents: low, maxCents: high } = range;
    const be = plain(`the amount ${not ? "isn’t" : "is"} `);
    if (low !== undefined && low === high) return [be, strong(dollars(low))];
    if (low === undefined) return [be, strong(`${dollars(high ?? 0)} or less`)];
    if (high === undefined) return [be, strong(`${dollars(low)} or more`)];
    return [
      be,
      plain("between "),
      strong(dollars(low)),
      plain(" and "),
      strong(dollars(high)),
    ];
  }
  const text = String(value);
  if (c.field === "direction")
    return [
      plain("money "),
      strong((text === "in") !== not ? "comes in" : "goes out"),
    ];
  if (c.field === "account")
    return [
      plain(not ? "it isn’t in " : "it’s in "),
      strong(names.account(text) ?? GONE),
    ];
  if (c.field === "type")
    return [
      plain(not ? "it isn’t " : "it’s "),
      strong(TYPE_WORDS[text] ?? text),
    ];
  return [
    plain(`${SUBJECTS[c.field]} ${COMPARE[c.op]![not ? 1 : 0]} `),
    strong(text),
  ];
}

function actionPieces(a: Actions, names: Names): Piece[][] {
  const parts: Piece[][] = [];
  if (a.categoryId !== undefined)
    parts.push([
      plain("set the category to "),
      { category: a.categoryId, name: names.category(a.categoryId) ?? GONE },
    ]);
  if (a.merchant !== undefined)
    parts.push([plain("rename it "), strong(a.merchant)]);
  if (a.type !== undefined)
    parts.push([plain("count it as "), strong(TYPE_WORDS[a.type]!)]);
  if (a.tags?.length)
    parts.push([
      plain("tag it "),
      strong(a.tags.map((id) => names.tag(id) ?? GONE).join(", ")),
    ]);
  if (a.note !== undefined)
    parts.push([plain("add the note "), strong(`“${a.note}”`)]);
  if (a.excluded !== undefined)
    parts.push([
      strong(
        a.excluded ? "leave it out of the totals" : "keep it in the totals",
      ),
    ]);
  if (a.reviewed !== undefined)
    parts.push([
      strong(a.reviewed ? "mark it reviewed" : "leave it unreviewed"),
    ]);
  return parts;
}

/** "a, b and c", in pieces. */
function joined(parts: Piece[][], last: string): Piece[] {
  return parts.flatMap((part, i) => [
    ...(i === 0 ? [] : [plain(i === parts.length - 1 ? ` ${last} ` : ", ")]),
    ...part,
  ]);
}

export function sentence(
  rule: { conditions: Conditions; actions: Actions; stop?: boolean },
  names: Names,
): Piece[] {
  const any = "any" in rule.conditions;
  return [
    plain("When "),
    ...joined(
      listOf(rule.conditions).map((c) => conditionPieces(c, names)),
      any ? "or" : "and",
    ),
    plain(", "),
    ...joined(actionPieces(rule.actions, names), "and"),
    plain(rule.stop ? ", then skip the rules below." : "."),
  ];
}

export const spoken = (pieces: Piece[]) =>
  pieces.map((p) => ("text" in p ? p.text : p.name)).join("");

/** A stored name is needed, and shows in history: the sentence, cut to fit. */
export function ruleName(pieces: Piece[]): string {
  const text = spoken(pieces);
  return text.length > 200 ? `${text.slice(0, 199)}…` : text;
}

// The editor's rows.

export type Field = Condition["field"];
export interface ConditionRow {
  key: number;
  field: Field;
  /** An operator, with `not:` before it, or `least` and `most` for amounts. */
  how: string;
  text: string;
  low: number | null;
  high: number | null;
}
export type ActionKind =
  "category" | "tags" | "merchant" | "type" | "totals" | "review" | "note";
export interface ActionRow {
  key: number;
  kind: ActionKind;
  text: string;
  tags: string[];
}
export interface Draft {
  any: boolean;
  conditions: ConditionRow[];
  actions: ActionRow[];
  stop: boolean;
}

export const FIELDS: { value: Field; label: string }[] = [
  { value: "merchant", label: "Merchant" },
  { value: "description", label: "Bank’s text" },
  { value: "amount", label: "Amount" },
  { value: "direction", label: "Direction" },
  { value: "account", label: "Account" },
  { value: "type", label: "Type" },
  { value: "note", label: "Note" },
];
const textHows = Object.entries(COMPARE).flatMap(([op, [is, not]]) => [
  { value: op, label: is },
  { value: `not:${op}`, label: not },
]);
const isOrNot = [
  { value: "eq", label: "is" },
  { value: "not:eq", label: "isn’t" },
];
export const HOWS: Record<Field, { value: string; label: string }[]> = {
  merchant: textHows,
  description: textHows,
  note: textHows,
  amount: [
    { value: "most", label: "is at most" },
    { value: "least", label: "is at least" },
    { value: "between", label: "is between" },
    { value: "eq", label: "is exactly" },
    { value: "not:between", label: "isn’t between" },
    { value: "not:eq", label: "isn’t exactly" },
  ],
  direction: [{ value: "eq", label: "is" }],
  account: isOrNot,
  type: isOrNot,
};
export const ACTIONS: { value: ActionKind; label: string }[] = [
  { value: "type", label: "Count as" },
  { value: "category", label: "Set category" },
  { value: "tags", label: "Add tags" },
  { value: "merchant", label: "Rename" },
  { value: "totals", label: "Totals" },
  { value: "review", label: "To Review" },
  { value: "note", label: "Add note" },
];

let keys = 0;
export const newCondition = (field: Field = "merchant"): ConditionRow => ({
  key: ++keys,
  field,
  how:
    field === "amount"
      ? "most"
      : field === "merchant" || field === "description" || field === "note"
        ? "contains"
        : "eq",
  text: field === "direction" ? "out" : field === "type" ? "regular" : "",
  low: null,
  high: null,
});
export const newAction = (kind: ActionKind = "category"): ActionRow => ({
  key: ++keys,
  kind,
  text:
    kind === "type"
      ? "regular"
      : kind === "totals"
        ? "out"
        : kind === "review"
          ? "done"
          : "",
  tags: [],
});

/**
 * The actions with one of them changed or added. The type stands before the
 * category and decides which there are: a type set beside a category starts as
 * that category's, and changing it lets go of one that no longer fits.
 */
export function withAction(
  rows: ActionRow[],
  next: ActionRow,
  typeOfCategory: (id: string) => TxnType | undefined,
): ActionRow[] {
  const old = rows.find((row) => row.key === next.key);
  const category = rows.find((r) => r.kind === "category" && r !== old);
  const kept = typeOfCategory(category?.text ?? "");
  if (next.kind === "type" && old?.kind !== "type" && kept)
    next = { ...next, text: kept };
  const all = old
    ? rows.map((row) => (row === old ? next : row))
    : [...rows, next];
  const type = all.find((row) => row.kind === "type");
  return all
    .map((row) => {
      if (row.kind !== "category" || !type) return row;
      const own = typeOfCategory(row.text);
      return own && own !== type.text ? { ...row, text: "" } : row;
    })
    .toSorted((a, b) => rankOf(a) - rankOf(b));
}
/** Only these two depend on each other; the rest stay where they were put. */
const rankOf = ({ kind }: ActionRow) =>
  kind === "type" ? 0 : kind === "category" ? 1 : 2;

export const emptyDraft = (): Draft => ({
  any: false,
  conditions: [newCondition()],
  actions: [newAction()],
  stop: false,
});

function readCondition(c: Condition): ConditionRow {
  const row = newCondition(c.field);
  const not = c.not ? "not:" : "";
  if (c.field === "amount") {
    if (typeof c.value !== "object")
      return { ...row, how: `${not}eq`, low: Number(c.value) };
    const { minCents: low = null, maxCents: high = null } = c.value;
    if (low !== null && high !== null)
      return { ...row, how: `${not}between`, low, high };
    // "Not $5 or more" is "at most $4.99".
    if (low !== null)
      return c.not && low > 0
        ? { ...row, how: "most", low: null, high: low - 1 }
        : { ...row, how: "least", low };
    return c.not
      ? { ...row, how: "least", low: high! + 1 }
      : { ...row, how: "most", high };
  }
  if (c.field === "direction")
    return {
      ...row,
      text: (c.value === "in") !== !!c.not ? "in" : "out",
    };
  return { ...row, how: not + c.op, text: String(c.value) };
}

export function readDraft(rule: {
  conditions: Conditions;
  actions: Actions;
  stop: boolean;
}): Draft {
  const a = rule.actions;
  const actions: ActionRow[] = [];
  const add = (kind: ActionKind, text: string, tags: string[] = []) =>
    actions.push({ ...newAction(kind), text, tags });
  if (a.type !== undefined) add("type", a.type);
  if (a.categoryId !== undefined) add("category", a.categoryId);
  if (a.tags?.length) add("tags", "", a.tags);
  if (a.merchant !== undefined) add("merchant", a.merchant);
  if (a.excluded !== undefined) add("totals", a.excluded ? "out" : "in");
  if (a.reviewed !== undefined) add("review", a.reviewed ? "done" : "waiting");
  if (a.note !== undefined) add("note", a.note);
  return {
    any: "any" in rule.conditions,
    conditions: listOf(rule.conditions).map(readCondition),
    actions,
    stop: rule.stop,
  };
}

/** Null while something is still to be filled in. */
function writeCondition(row: ConditionRow): Condition | null {
  const not = row.how.startsWith("not:");
  const op = row.how.replace("not:", "");
  const flag = not ? { not: true } : {};
  if (row.field === "amount") {
    if (op === "eq")
      return row.low === null
        ? null
        : { field: "amount", op: "eq", value: row.low, ...flag };
    const value = {
      ...(op !== "most" && row.low !== null && { minCents: row.low }),
      ...(op !== "least" && row.high !== null && { maxCents: row.high }),
    };
    if (Object.keys(value).length < (op === "between" ? 2 : 1)) return null;
    return { field: "amount", op: "between", value, ...flag };
  }
  const value = row.text.trim();
  if (!value) return null;
  return { field: row.field, op: op as Condition["op"], value, ...flag };
}

/** The rule a draft describes, with what is unfinished left out. */
export function writeDraft(draft: Draft): {
  conditions: Conditions | null;
  actions: Actions;
  /** Nothing is left to fill in. */
  complete: boolean;
} {
  const conditions = draft.conditions.map(writeCondition);
  const whole = conditions.every((c) => c !== null) && conditions.length > 0;
  const actions: Actions = {};
  let filled = draft.actions.length > 0;
  for (const { kind, text, tags } of draft.actions) {
    const value = text.trim();
    if (kind === "tags") {
      if (tags.length) actions.tags = tags;
      else filled = false;
    } else if (!value) filled = false;
    else if (kind === "category") actions.categoryId = value;
    else if (kind === "merchant") actions.merchant = value;
    else if (kind === "type") actions.type = value as Actions["type"];
    else if (kind === "totals") actions.excluded = value === "out";
    else if (kind === "review") actions.reviewed = value === "done";
    else actions.note = value;
  }
  return {
    conditions: !whole
      ? null
      : draft.any && conditions.length > 1
        ? { any: conditions }
        : { all: conditions },
    actions,
    complete: whole && filled,
  };
}

/** A rule made from one transaction: this merchant goes in this category. */
export function draftFrom(t: {
  merchant: string;
  merchantSource: string;
  bankMerchant: string;
  categoryId: string | null;
  type: string | null;
  typeReason: string | null;
}): Draft {
  const actions: ActionRow[] = [];
  if (t.typeReason === "user" && t.type)
    actions.push({ ...newAction("type"), text: t.type });
  if (t.categoryId || !actions.length)
    actions.push({ ...newAction("category"), text: t.categoryId ?? "" });
  // A name given by hand goes on to the rest of them.
  if (t.merchant !== t.bankMerchant)
    actions.push({ ...newAction("merchant"), text: t.merchant });
  return {
    any: false,
    // Rules read the bank's name, which is what it will send next time.
    conditions: [
      { ...newCondition("merchant"), how: "eq", text: t.bankMerchant },
    ],
    actions,
    stop: false,
  };
}

/**
 * What was set by hand on one transaction, as a rule for all with its name.
 * Null when nothing was.
 */
export function sameForAll(t: {
  merchant: string;
  merchantSource: string;
  bankMerchant: string;
  categoryId: string | null;
  categorySource: string;
  userType: string | null;
  reviewed: boolean;
  splits: readonly unknown[];
}): { conditions: Conditions; actions: Actions } | null {
  const actions: Actions = {
    ...(t.categorySource === "user" &&
      t.categoryId &&
      !t.splits.length && { categoryId: t.categoryId }),
    ...(t.merchantSource === "user" &&
      t.merchant !== t.bankMerchant && { merchant: t.merchant }),
    ...(t.userType && { type: t.userType as Actions["type"] }),
  };
  if (!t.bankMerchant.trim() || !Object.keys(actions).length) return null;
  return {
    // Rules read the bank's name, which is what it will send next time.
    conditions: {
      all: [{ field: "merchant", op: "eq", value: t.bankMerchant }],
    },
    // Setting any of these by hand settles it, so it does for the rest.
    actions: { ...actions, ...(t.reviewed && { reviewed: true }) },
  };
}

/** Whether a rule that is on already does all of this. */
export const covers = (
  rule: Pick<Rule, "conditions" | "actions" | "enabled">,
  wanted: { conditions: Conditions; actions: Actions },
) => {
  const [has, ...more] = listOf(rule.conditions);
  const [asks] = listOf(wanted.conditions);
  return (
    rule.enabled &&
    !more.length &&
    !has?.not &&
    has?.field === asks?.field &&
    has?.op === asks?.op &&
    has?.value === asks?.value &&
    Object.entries(wanted.actions).every(
      ([key, value]) => rule.actions[key as keyof Actions] === value,
    )
  );
};

/** "Count it as a transfer and mark it reviewed". */
export function doing(actions: Actions, names: Names): string {
  const text = spoken(joined(actionPieces(actions, names), "and"));
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// Before and after.

/** What changes on one transaction, as short pairs of words. */
export function changesOf(
  { before, after }: Sample,
  names: Names,
): { from: string; to: string }[] {
  const pairs: { from: string; to: string }[] = [];
  const category = ({ categoryId: id, type }: Sample["before"]) =>
    id === null
      ? noCategory(readType(type))
      : (names.category(id) ?? "Deleted category");
  const type = (value: string | null) =>
    value === null ? "Unknown" : typeNames[readType(value)];
  if (before.categoryId !== after.categoryId)
    pairs.push({
      from: category(before),
      to: category(after),
    });
  if (before.merchant !== after.merchant)
    pairs.push({ from: before.merchant, to: after.merchant });
  if (before.type !== after.type)
    pairs.push({ from: type(before.type), to: type(after.type) });
  const added = after.tagIds.filter((id) => !before.tagIds.includes(id));
  const gone = before.tagIds.filter((id) => !after.tagIds.includes(id));
  const tags = (ids: string[]) =>
    ids.length
      ? ids.map((id) => `#${names.tag(id) ?? "deleted tag"}`).join(" ")
      : "No tag";
  if (added.length || gone.length)
    pairs.push({ from: tags(gone), to: tags(added) });
  if (before.excluded !== after.excluded)
    pairs.push(
      after.excluded
        ? { from: "In the totals", to: "Left out" }
        : { from: "Left out", to: "In the totals" },
    );
  if (before.reviewed !== after.reviewed)
    pairs.push(
      after.reviewed
        ? { from: "To review", to: "Reviewed" }
        : { from: "Reviewed", to: "To review" },
    );
  if (before.note !== after.note)
    pairs.push({
      from: before.note ? `“${before.note}”` : "No note",
      to: after.note ? `“${after.note}”` : "No note",
    });
  return pairs;
}

const HELD: Record<Sample["held"][number], string> = {
  category: "chose its category",
  merchant: "named it",
  notes: "wrote its note",
  excluded: "decided whether it counts",
  reviewed: "reviewed it",
  type: "chose its type",
  tags: "took the tag off",
  split: "split it",
};
/** "You chose its category and named it." */
export function whyHeld(held: Sample["held"]): string {
  const words = held.map((h) => HELD[h]);
  const last = words.pop();
  return `You ${words.length ? `${words.join(", ")} and ` : ""}${last}.`;
}

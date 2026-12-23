// User-written rules (SPEC section 5): what a rule may say, and what the list of
// rules wants a transaction to look like. Pure. Nothing here knows what is
// stored or who set it; packages/db decides what a result may overwrite.
//
// Conditions read the bank's facts, plus anything the user or an earlier rule
// in this same pass has set. Never what an earlier run stored, so that running
// the same rules again gives the same answer.
import { RE2JS } from "re2js";
import type { TransactionType } from "./types.ts";

export const RULE_FIELDS = [
  "description",
  "merchant",
  "amount",
  "direction",
  "account",
  "type",
  "note",
] as const;
export const RULE_OPERATORS = [
  "eq",
  "contains",
  "startsWith",
  "matches",
  "between",
] as const;
export type RuleField = (typeof RULE_FIELDS)[number];
export type RuleOperator = (typeof RULE_OPERATORS)[number];

/** Amounts are sizes in cents, without a sign. `direction` says in or out. */
export type AmountRange = { minCents?: number; maxCents?: number };

export interface RuleCondition {
  field: RuleField;
  op: RuleOperator;
  value: string | number | AmountRange;
  not?: boolean;
}
export type RuleConditions =
  { all: RuleCondition[] } | { any: RuleCondition[] };

export interface RuleActions {
  categoryId?: string;
  type?: TransactionType;
  merchant?: string;
  /** Added to the transaction. Tags from several rules add up. */
  tags?: string[];
  note?: string;
  excluded?: boolean;
  reviewed?: boolean;
}

export interface Rule {
  id: string;
  conditions: RuleConditions;
  actions: RuleActions;
  stop: boolean;
}

export interface RuleSubject {
  description: string;
  /** The user's name for the merchant if they chose one, else the bank's. */
  merchant: string;
  merchantByUser: boolean;
  amountCents: number;
  accountId: string;
  /** The user's type if they chose one, else what the bank's facts say. */
  type: TransactionType | null;
  typeByUser: boolean;
  /** The user's note, else what a payment app says it was for. */
  note: string | null;
  noteByUser: boolean;
}

/** What the matching rules want. A field nobody sets is absent. */
export type RuleOutcome = Omit<RuleActions, "tags"> & {
  tags: string[];
  matched: string[];
};

export type RuleProblem = { field: string; message: string };

const TEXT_OPERATORS: readonly RuleOperator[] = [
  "eq",
  "contains",
  "startsWith",
  "matches",
];
const OPERATORS: Record<RuleField, readonly RuleOperator[]> = {
  description: TEXT_OPERATORS,
  merchant: TEXT_OPERATORS,
  note: TEXT_OPERATORS,
  amount: ["eq", "between"],
  direction: ["eq"],
  account: ["eq"],
  type: ["eq"],
};
const ACTION_KEYS = [
  "categoryId",
  "type",
  "merchant",
  "tags",
  "note",
  "excluded",
  "reviewed",
];
const TYPES = ["regular", "income", "transfer"];
const MAX_CENTS = 1_000_000_000_000;
const MAX_CONDITIONS = 20;
const MAX_TEXT = 200;
const MAX_NOTE = 1000;
const MAX_TAGS = 20;
/** RE2 program instructions. Matching takes time linear in text times this. */
const MAX_PROGRAM = 500;

const fold = (text: string) => text.normalize("NFC").toLowerCase();

const problem = (field: string, message: string): RuleProblem => ({
  field,
  message,
});

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isCents = (value: unknown): value is number =>
  Number.isInteger(value) &&
  (value as number) >= 0 &&
  (value as number) <= MAX_CENTS;

function compilePattern(pattern: string) {
  const compiled = RE2JS.compile(pattern, RE2JS.CASE_INSENSITIVE);
  if (compiled.programSize() > MAX_PROGRAM) throw Error("too large");
  return compiled;
}

function conditionError(c: unknown, at: string): RuleProblem | null {
  if (!isObject(c)) return problem(at, "Each condition needs a field.");
  const field = c.field as RuleField;
  if (!RULE_FIELDS.includes(field))
    return problem(at + ".field", "Choose what the condition looks at.");
  const op = c.op as RuleOperator;
  if (!OPERATORS[field].includes(op))
    return problem(at + ".op", `That comparison does not work on ${field}.`);
  if (c.not !== undefined && typeof c.not !== "boolean")
    return problem(at + ".not", "Not is either on or off.");
  if (Object.keys(c).some((k) => !["field", "op", "value", "not"].includes(k)))
    return problem(at, "Remove the extra condition values.");
  const value = c.value;
  const bad = (message: string) => problem(at + ".value", message);
  if (op === "between") {
    if (
      !isObject(value) ||
      Object.keys(value).some((k) => k !== "minCents" && k !== "maxCents")
    )
      return bad("Give a lowest amount, a highest amount or both.");
    const { minCents, maxCents } = value;
    if (minCents === undefined && maxCents === undefined)
      return bad("Give a lowest amount, a highest amount or both.");
    for (const cents of [minCents, maxCents])
      if (cents !== undefined && !isCents(cents))
        return bad("Amounts are whole cents, zero or more.");
    if (
      minCents !== undefined &&
      maxCents !== undefined &&
      (minCents as number) > (maxCents as number)
    )
      return bad("The lowest amount is above the highest.");
    return null;
  }
  if (field === "amount")
    return isCents(value)
      ? null
      : bad("Amounts are whole cents, zero or more.");
  if (typeof value !== "string" || !value.trim())
    return bad("Enter a value to compare with.");
  if (value.length > MAX_TEXT) return bad("That value is too long.");
  if (field === "direction" && value !== "in" && value !== "out")
    return bad("Direction is in or out.");
  if (field === "type" && !TYPES.includes(value))
    return bad("Type is regular, income or transfer.");
  if (op === "matches") {
    try {
      compilePattern(value);
    } catch {
      return bad("That pattern is not valid or is too complex.");
    }
  }
  return null;
}

/** Why conditions joined by "all" can never all hold, if that is plain. */
function contradiction(list: readonly RuleCondition[]): boolean {
  const key = (c: RuleCondition) => {
    const value =
      typeof c.value === "string" && c.op !== "matches"
        ? fold(c.value)
        : JSON.stringify(c.value);
    return JSON.stringify([c.field, c.op, value]);
  };
  const wanted = new Set(list.filter((c) => !c.not).map(key));
  if (list.some((c) => c.not && wanted.has(key(c)))) return true;
  const only = new Map<string, string>();
  let low = 0;
  let high = MAX_CENTS;
  for (const c of list) {
    if (c.not) continue;
    if (c.field === "amount") {
      const range =
        c.op === "eq"
          ? { minCents: c.value as number, maxCents: c.value as number }
          : (c.value as AmountRange);
      low = Math.max(low, range.minCents ?? 0);
      high = Math.min(high, range.maxCents ?? MAX_CENTS);
    } else if (c.op === "eq") {
      const value = fold(c.value as string);
      const other = only.get(c.field);
      if (other !== undefined && other !== value) return true;
      only.set(c.field, value);
    }
  }
  if (low > high) return true;
  // Ruling out every possible direction or type leaves nothing.
  const ruledOut = (field: RuleField) =>
    new Set(list.filter((c) => c.not && c.field === field).map((c) => c.value));
  return ruledOut("direction").size === 2 || ruledOut("type").size === 3;
}

/** The first thing wrong with a rule's conditions or actions, or null. */
export function ruleError(
  conditions: unknown,
  actions: unknown,
): RuleProblem | null {
  if (!isObject(conditions))
    return problem("conditions", "Add at least one condition.");
  const keys = Object.keys(conditions);
  if (keys.length !== 1 || (keys[0] !== "all" && keys[0] !== "any"))
    return problem("conditions", "Join conditions by all or by any.");
  const list = conditions[keys[0]];
  if (!Array.isArray(list) || !list.length)
    return problem("conditions", "Add at least one condition.");
  if (list.length > MAX_CONDITIONS)
    return problem("conditions", "That is too many conditions.");
  for (const [i, c] of list.entries()) {
    const error = conditionError(c, `conditions.${keys[0]}.${i}`);
    if (error) return error;
  }
  if (keys[0] === "all" && contradiction(list as RuleCondition[]))
    return problem(
      "conditions",
      "No transaction can match all of these conditions.",
    );

  if (!isObject(actions)) return problem("actions", "Add at least one action.");
  const set = Object.entries(actions).filter(([, v]) => v !== undefined);
  if (!set.length) return problem("actions", "Add at least one action.");
  for (const [name, value] of set) {
    const bad = (message: string) => problem("actions." + name, message);
    if (!ACTION_KEYS.includes(name)) return bad("That action does not exist.");
    if (name === "type" && !TYPES.includes(value as string))
      return bad("Type is regular, income or transfer.");
    if (
      (name === "excluded" || name === "reviewed") &&
      typeof value !== "boolean"
    )
      return bad("Choose yes or no.");
    if (name === "tags") {
      if (
        !Array.isArray(value) ||
        !value.length ||
        value.length > MAX_TAGS ||
        value.some((id) => typeof id !== "string" || !id) ||
        new Set(value).size !== value.length
      )
        return bad("Choose one or more different tags.");
    } else if (name === "categoryId" || name === "merchant") {
      if (typeof value !== "string" || !value.trim() || value.length > MAX_TEXT)
        return bad("Enter a value.");
    } else if (name === "note") {
      if (typeof value !== "string" || !value.trim() || value.length > MAX_NOTE)
        return bad("Enter a note of at most 1000 characters.");
    }
  }
  return null;
}

/** A subject as the rules so far have left it, with folded text kept. */
type Running = RuleSubject & {
  folded: { description?: string; merchant?: string; note?: string };
};
type Test = (s: Running) => boolean;

function compileCondition(c: RuleCondition): Test {
  const test = positive(c);
  return c.not ? (s) => !test(s) : test;
}

function positive(c: RuleCondition): Test {
  const { field, op, value } = c;
  if (field === "amount") {
    const range =
      op === "eq"
        ? { minCents: value as number, maxCents: value as number }
        : (value as AmountRange);
    const low = range.minCents ?? 0;
    const high = range.maxCents ?? MAX_CENTS;
    return (s) => {
      const size = Math.abs(s.amountCents);
      return size >= low && size <= high;
    };
  }
  const wanted = value as string;
  if (field === "direction")
    return wanted === "in"
      ? (s) => s.amountCents > 0
      : (s) => s.amountCents < 0;
  if (field === "account") return (s) => s.accountId === wanted;
  if (field === "type") return (s) => s.type === wanted;
  // Text. A missing note matches nothing, so "not" of it matches.
  if (op === "matches") {
    const pattern = compilePattern(wanted);
    return (s) => {
      const text = s[field];
      return text !== null && pattern.test(text);
    };
  }
  const needle = fold(wanted);
  const compare: (text: string) => boolean =
    op === "eq"
      ? (text) => text === needle
      : op === "contains"
        ? (text) => text.includes(needle)
        : (text) => text.startsWith(needle);
  return (s) => {
    const text = s[field];
    if (text === null) return false;
    return compare((s.folded[field] ??= fold(text)));
  };
}

/**
 * Turns rules, in the order they run, into one function. A later rule wins over
 * an earlier one field by field, and a matching rule that stops ends the run.
 * Rules must have passed `ruleError`.
 */
export function compileRules(
  rules: readonly Rule[],
): (subject: RuleSubject) => RuleOutcome {
  const compiled = rules.map((rule) => {
    const any = "any" in rule.conditions;
    const list =
      "any" in rule.conditions ? rule.conditions.any : rule.conditions.all;
    const tests = list.map(compileCondition);
    const matches: Test = any
      ? (s) => tests.some((test) => test(s))
      : (s) => tests.every((test) => test(s));
    return { rule, matches };
  });
  return (subject) => {
    const running: Running = { ...subject, folded: {} };
    const outcome: RuleOutcome = { tags: [], matched: [] };
    for (const { rule, matches } of compiled) {
      if (!matches(running)) continue;
      outcome.matched.push(rule.id);
      const { tags, ...actions } = rule.actions;
      Object.assign(outcome, actions);
      for (const tag of tags ?? [])
        if (!outcome.tags.includes(tag)) outcome.tags.push(tag);
      if (actions.merchant !== undefined && !running.merchantByUser) {
        running.merchant = actions.merchant;
        running.folded.merchant = undefined;
      }
      if (actions.note !== undefined && !running.noteByUser) {
        running.note = actions.note;
        running.folded.note = undefined;
      }
      if (actions.type !== undefined && !running.typeByUser)
        running.type = actions.type;
      if (rule.stop) break;
    }
    return outcome;
  };
}

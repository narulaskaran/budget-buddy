// Learns how a person files things from what they chose or confirmed: whether a
// row is spending, income or a transfer, and in which category. It starts from
// the app's own answer, and labels pull it away from there. Multiclass logistic
// regression, trained with stochastic gradient descent on hashed pieces of the
// text and a few facts. It is small enough to train again from every label each
// time, so undoing a label undoes what it taught.
import { noteKey } from "./notes.ts";
import { merchantKey } from "./order.ts";

export interface Example {
  /** The bank's name for the merchant, not one the user gave it. */
  merchant: string;
  description: string;
  /** What a payment was for, from the payment app. */
  bankNote: string | null;
  amountCents: number;
  /** YYYY-MM-DD */
  date: string;
  accountId: string;
  plaidPrimary: string | null;
  plaidDetailed: string | null;
  /** What the app would answer without learning, from the bank's category. */
  hint: string | null;
}
export interface Label extends Example {
  answer: string;
  /** How much it teaches; 1 for a person's own word. */
  weight?: number;
}
export interface Guess {
  answer: string;
  /** From 0 to 1. Only a backtest says how far to trust it. */
  confidence: number;
}
export interface Classifier {
  readonly answers: readonly string[];
  /** One row for each slot, one column for each answer. */
  readonly weights: Float32Array;
}

const SLOTS = 4096;
const PASSES = 30;
const RATE = 0.5;
/** Pulls every weight toward zero a little after each pass. */
const DECAY = 0.002;
/** The hint's head start: the most likely answer, but not certain. */
const HEAD_START = 4;

type Features = {
  slots: Uint16Array;
  values: Float32Array;
  /** The column of the hint, or -1. */
  hint: number;
};

/** FNV-1a. */
function slot(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1)
    hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0) % SLOTS;
}

/** Store and reference numbers say nothing, so digits all look alike. */
function pieces(text: string): Set<string> {
  const padded = ` ${noteKey(text).replace(/\d+/g, "0")} `;
  const found = new Set<string>();
  for (const size of [3, 4])
    for (let at = 0; at + size <= padded.length; at += 1)
      found.add(padded.slice(at, at + size));
  return found;
}

function features(example: Example, answers: readonly string[]): Features {
  const sum = new Map<number, number>();
  const add = (name: string, value: number) => {
    const at = slot(name);
    sum.set(at, (sum.get(at) ?? 0) + value);
  };
  // Long text counts no more than short text.
  const text = (kind: string, words: string, weight: number) => {
    const found = pieces(words);
    for (const piece of found)
      add(`${kind}:${piece}`, weight / Math.sqrt(found.size));
  };
  add("always", 0.3);
  add(`merchant=${merchantKey(example.merchant)}`, 1);
  text("merchant", example.merchant, 1);
  text("description", example.description, 0.5);
  if (example.bankNote) text("note", example.bankNote, 1);
  if (example.plaidPrimary) add(`primary=${example.plaidPrimary}`, 0.5);
  if (example.plaidDetailed) add(`detailed=${example.plaidDetailed}`, 1);
  // Each step is about half as much again as the last.
  const size = Math.round(
    2 * Math.log2(1 + Math.abs(example.amountCents) / 100),
  );
  add(`amount=${example.amountCents < 0 ? "out" : "in"}${size}`, 0.4);
  add(`account=${example.accountId}`, 0.3);
  const weekday = new Date(`${example.date}T00:00:00Z`).getUTCDay();
  add(`weekday=${weekday}`, 0.2);
  return {
    slots: Uint16Array.from(sum.keys()),
    values: Float32Array.from(sum.values()),
    hint: example.hint ? answers.indexOf(example.hint) : -1,
  };
}

/** Fills `out` with the chance of each answer. */
function chances(weights: Float32Array, x: Features, out: Float64Array) {
  const width = out.length;
  out.fill(0);
  if (x.hint >= 0) out[x.hint] = HEAD_START;
  for (let i = 0; i < x.slots.length; i += 1) {
    const row = x.slots[i]! * width;
    for (let k = 0; k < width; k += 1)
      out[k]! += weights[row + k]! * x.values[i]!;
  }
  const top = out.reduce((a, b) => Math.max(a, b), -Infinity);
  let total = 0;
  for (let k = 0; k < width; k += 1) total += out[k] = Math.exp(out[k]! - top);
  for (let k = 0; k < width; k += 1) out[k]! /= total;
}

/**
 * `choices` are all that may be guessed; with no labels yet, the guess is the
 * hint. The same input in the same order always gives the same classifier.
 */
export function trainClassifier(
  labels: readonly Label[],
  choices: readonly string[],
): Classifier {
  const answers = [...new Set(choices)].sort();
  const width = answers.length;
  const column = new Map(answers.map((id, k) => [id, k]));
  const rows = labels.map((label) => {
    const k = column.get(label.answer);
    if (k === undefined)
      throw new Error("A label's answer is not among the choices");
    return { x: features(label, answers), k, weight: label.weight ?? 1 };
  });
  const weights = new Float32Array(SLOTS * width);
  const p = new Float64Array(width);
  let seed = 1;
  const below = (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  };
  for (let pass = 0; pass < PASSES; pass += 1) {
    for (let i = rows.length - 1; i > 0; i -= 1) {
      const j = below(i + 1);
      [rows[i], rows[j]] = [rows[j]!, rows[i]!];
    }
    const rate = RATE / (1 + pass / 10);
    for (const { x, k: chosen, weight } of rows) {
      chances(weights, x, p);
      p[chosen]! -= 1;
      for (let i = 0; i < x.slots.length; i += 1) {
        const row = x.slots[i]! * width,
          step = rate * weight * x.values[i]!;
        for (let k = 0; k < width; k += 1) weights[row + k]! -= step * p[k]!;
      }
    }
    for (let i = 0; i < weights.length; i += 1) weights[i]! *= 1 - DECAY;
  }
  return { answers, weights };
}

/** Every answer it knows, likeliest first. */
export function classify(model: Classifier, example: Example): Guess[] {
  const p = new Float64Array(model.answers.length);
  chances(model.weights, features(example, model.answers), p);
  return model.answers
    .map((answer, k) => ({ answer, confidence: p[k]! }))
    .sort((a, b) => b.confidence - a.confidence);
}

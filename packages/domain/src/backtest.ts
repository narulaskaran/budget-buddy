// How the classifier would have done: each label is guessed from earlier ones
// only, beside the app's own answer and a plain memory of each merchant.
import { classify, trainClassifier, type Label } from "./classifier.ts";
import { merchantKey } from "./order.ts";

export interface Score {
  right: number;
  of: number;
}
export interface Backtest {
  /** Labels that were guessed; the first few only teach. */
  tested: number;
  groups: {
    name:
      "all" | "seen merchant" | "new merchant" | "hint wrong" | "hint right";
    hint: Score;
    memory: Score;
    model: Score;
    /** The person's answer was among the model's first three. */
    topThree: Score;
  }[];
  /** The model where it is at least this sure, the hint elsewhere. */
  /** By the person's answer: how often each was found. */
  answers: { answer: string; hint: Score; model: Score }[];
  bars: { bar: number; model: Score; together: Score }[];
}

const BARS = [0.5, 0.6, 0.7, 0.8, 0.9, 0.95];
/** Train again this many times at most, however long the history. */
const ROUNDS = 100;

/** `trials` go oldest first. */
export function backtest(
  trials: readonly Label[],
  choices: readonly string[],
  /** Labels nobody has checked. They teach, and are never tested. */
  seeds: readonly Label[] = [],
  warmup = 10,
): Backtest {
  for (let i = 1; i < trials.length; i += 1)
    if (trials[i]!.date < trials[i - 1]!.date)
      throw new Error("Labels must go oldest first");
  const score = (): Score => ({ right: 0, of: 0 });
  const names = [
    "all",
    "seen merchant",
    "new merchant",
    "hint wrong",
    "hint right",
  ] as const;
  const groups = names.map((name) => ({
    name,
    hint: score(),
    memory: score(),
    model: score(),
    topThree: score(),
  }));
  const bars = BARS.map((bar) => ({ bar, model: score(), together: score() }));
  const mark = (s: Score, right: boolean) => {
    s.of += 1;
    if (right) s.right += 1;
  };

  const every = Math.max(1, Math.ceil((trials.length - warmup) / ROUNDS));
  const last = new Map<string, string>();
  const answers = new Map<string, { hint: Score; model: Score }>();
  let tested = 0;
  for (let from = warmup; from < trials.length; from += every) {
    const known = trials.slice(0, from);
    // The memory learns no sooner than the model does.
    for (const t of known.slice(from === warmup ? 0 : from - every))
      last.set(merchantKey(t.merchant), t.answer);
    const model = trainClassifier([...seeds, ...known], choices);
    for (const t of trials.slice(from, from + every)) {
      tested += 1;
      const guesses = classify(model, t);
      const best = guesses[0];
      const remembered = last.get(merchantKey(t.merchant));
      const hintRight = t.hint === t.answer;
      const modelRight = best?.answer === t.answer;
      const inThree = guesses.slice(0, 3).some((g) => g.answer === t.answer);
      const found = answers.get(t.answer) ?? { hint: score(), model: score() };
      answers.set(t.answer, found);
      mark(found.hint, hintRight);
      mark(found.model, modelRight);
      const wanted = {
        all: true,
        "seen merchant": remembered !== undefined,
        "new merchant": remembered === undefined,
        "hint wrong": !hintRight,
        "hint right": hintRight,
      };
      for (const group of groups) {
        if (!wanted[group.name]) continue;
        mark(group.hint, hintRight);
        mark(group.memory, (remembered ?? t.hint) === t.answer);
        mark(group.model, modelRight);
        mark(group.topThree, inThree);
      }
      for (const { bar, model: sure, together } of bars) {
        const use = best !== undefined && best.confidence >= bar;
        if (use) mark(sure, modelRight);
        mark(together, use ? modelRight : hintRight);
      }
    }
  }
  return {
    tested,
    groups,
    answers: [...answers].map(([answer, found]) => ({ answer, ...found })),
    bars,
  };
}

// Would the classifier have guessed what you chose? Reads one database or
// backup, changes nothing, and prints totals only, never a merchant.
//
//   node packages/db/backtest-categories.ts <file> [seeds.json] [seed weight]
import { backtest, type Label, type Score } from "@budget-buddy/domain";
import { open } from "./src/database.ts";
import { loadLabels, seedCategories, TYPES } from "./src/labels.ts";
import { readSeeds, SEED_WEIGHT, seedLabels } from "./src/seeds.ts";

const [file, seedFile, weight = String(SEED_WEIGHT)] = process.argv.slice(2);
if (!file) {
  console.error("backtest-categories.ts <file> [seeds.json] [seed weight]");
  process.exit(1);
}
const db = open(file, true);
const labels = loadLabels(db);
const allowed = new Map(seedCategories(db).map((c) => [c.id, c.type]));
db.close();
const seeds = seedLabels(
  seedFile ? readSeeds(seedFile) : [],
  labels,
  allowed,
  Number(weight),
);

const show = ({ right, of }: Score) =>
  of ? `${right}/${of} (${Math.round((100 * right) / of)}%)` : "none";

function report(
  what: string,
  own: Label[],
  choices: readonly string[],
  seeded: Label[],
  each: boolean,
) {
  const { tested, groups, answers, bars } = backtest(own, choices, seeded);
  const used = new Set(own.map((l) => l.answer)).size;
  console.log(
    `\n${what}: ${own.length} labels with ${used} answers, ${seeded.length} seeds; ${tested} guessed from earlier labels only.`,
  );
  if (!tested) return;
  console.table(
    Object.fromEntries(
      groups.map(({ name, hint, memory, model, topThree }) => [
        name,
        {
          "bank says": show(hint),
          "last choice, else bank": show(memory),
          model: show(model),
          "in model's top 3": show(topThree),
        },
      ]),
    ),
  );
  if (each)
    console.table(
      Object.fromEntries(
        answers.map((a) => [
          a.answer,
          { "bank says": show(a.hint), model: show(a.model) },
        ]),
      ),
    );
  console.table(
    Object.fromEntries(
      bars.map(({ bar, model, together }) => [
        `${Math.round(bar * 100)}% sure`,
        { "model used": show(model), "else bank": show(together) },
      ]),
    ),
  );
}
report("Type", labels.types, TYPES, seeds.types, true);
for (const [what, type] of [
  ["Spending category", "regular"],
  ["Income category", "income"],
] as const)
  report(
    what,
    labels.categories.filter((label) => label.type === type),
    [...allowed.keys()].filter((id) => allowed.get(id) === type),
    seeds.categories.filter((label) => label.type === type),
    false,
  );

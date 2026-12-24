// Puts the labels `seed-labels.ts` collected into a database, for the classifier
// to start from. Safe to repeat.
//
//   node packages/db/import-seeds.ts <database> <seeds.json>
import { open } from "./src/database.ts";
import { importSeeds } from "./src/learn.ts";
import { readSeeds } from "./src/seeds.ts";

const [file, from] = process.argv.slice(2);
const seeds = from ? readSeeds(from) : [];
if (!file || !seeds.length) {
  console.error("import-seeds.ts <database> <seeds.json>, with seeds in it");
  process.exit(1);
}
const db = open(file);
try {
  console.log(`${importSeeds(db, seeds)} of ${seeds.length} seeds stored`);
} finally {
  db.close();
}

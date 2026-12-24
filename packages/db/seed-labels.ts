// Asks a decision model for a first label for every row nobody has looked at.
// This sends those transactions to that service. The database is only read; the
// labels go to a file of their own, and a second run asks only for what is new.
//
//   DECIDE_API_KEY=... node packages/db/seed-labels.ts <database> <seeds.json> [limit]
import { open } from "./src/database.ts";
import { loadLabels, seedCategories } from "./src/labels.ts";
import { askSeed, readSeeds, writeSeeds, type Ask } from "./src/seeds.ts";

const [file, out, limit = "Infinity"] = process.argv.slice(2);
const key = process.env.DECIDE_API_KEY?.trim();
const url = process.env.DECIDE_URL ?? "https://openrouter.ai/api/v1/systemone";
const model = process.env.DECIDE_MODEL ?? "typesafe/jev-1.16";
if (!file || !out || !key || !(Number(limit) > 0)) {
  console.error(
    "DECIDE_API_KEY=... seed-labels.ts <database> <seeds.json> [limit]",
  );
  process.exit(1);
}

const db = open(file, true);
const { open: rows } = loadLabels(db);
const categories = seedCategories(db);
db.close();

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const ask: Ask = async (body) => {
  for (let attempt = 1; ; attempt += 1) {
    let status = 0;
    try {
      const response = await fetch(url, {
        method: "POST",
        signal: AbortSignal.timeout(30_000),
        headers: {
          authorization: `Bearer ${key}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model,
          ...body,
          ...(new URL(url).hostname === "openrouter.ai"
            ? { provider: { zdr: true, data_collection: "deny" } }
            : {}),
        }),
      });
      status = response.status;
      if (response.ok)
        return (await response.json()) as Awaited<ReturnType<Ask>>;
    } catch {
      // No answer; the same as a busy server.
    }
    const worth = status === 0 || status === 429 || status >= 500;
    if (!worth || attempt === 5)
      throw new Error(`The decision model failed: HTTP ${status || "none"}`);
    await wait(500 * 2 ** attempt);
  }
};

const seeds = readSeeds(out);
const have = new Set(seeds.map((seed) => seed.id));
const todo = rows.filter((row) => !have.has(row.id)).slice(0, Number(limit));
console.log(
  `${rows.length} open rows, ${have.size} seeds, asking ${todo.length}`,
);
let tokens = 0,
  failure: unknown;
const worker = async () => {
  while (failure === undefined) {
    const row = todo.shift();
    if (!row) return;
    try {
      const found = await askSeed(row, categories, ask);
      seeds.push(found.seed);
      tokens += found.tokens;
      if (seeds.length % 200 === 0) writeSeeds(out, seeds);
    } catch (error) {
      failure ??= error;
    }
  }
};
await Promise.all(Array.from({ length: 8 }, worker));
writeSeeds(out, seeds);
console.log(`${seeds.length} seeds saved; ${tokens} tokens sent`);
if (failure !== undefined) {
  console.error(failure instanceof Error ? failure.message : failure);
  process.exit(1);
}

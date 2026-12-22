// Prints a hash of everything the mock says, for the determinism tests.
import { createHash } from "node:crypto";
import { mockBank } from "../src/index.ts";

export async function dump(today: string, seed: number): Promise<string> {
  const bank = mockBank({ today, seed });
  const { connector } = bank;
  const signal = new AbortController().signal;
  const link = bank.completeLink();
  const { accessToken: token } = await connector.exchange(
    link.publicToken,
    signal,
  );
  const said: unknown[] = [link];
  let cursor: string | null = null;
  for (let step = 0; step < 3; step++) {
    for (;;) {
      const page = await connector.syncPage(token, cursor, signal);
      said.push(page);
      cursor = page.nextCursor;
      if (!page.hasMore) break;
    }
    said.push(
      await connector.accounts(token, signal),
      await connector.holdings(token, signal),
      await connector.investmentHistory(token, today, signal),
      await connector.status(token, signal),
    );
    bank.advance();
  }
  return JSON.stringify(said);
}

const [today, seed] = process.argv.slice(2);
if (process.argv[1] === import.meta.filename) {
  const bytes = await dump(today!, Number(seed));
  console.log(
    JSON.stringify({
      offset: new Date(`${today}T12:00:00Z`).getTimezoneOffset(),
      hash: createHash("sha256").update(bytes).digest("hex"),
      dates: [...new Set(bytes.match(/(?<="date":")[\d-]{10}/g))],
    }),
  );
}

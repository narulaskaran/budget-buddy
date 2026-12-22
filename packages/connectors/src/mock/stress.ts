// Padding for speed tests, in awkward shapes: one very busy merchant, many
// equal amounts, and many equal transfers that could pair with one another.
// It is not meant to be believable.
import { addDays } from "../calendar.ts";
import type { Entry, NewEntry } from "./ledger.ts";

export function padHistory(
  history: Entry[],
  size: number,
  start: string,
  today: string,
): Entry[] {
  if (!Number.isSafeInteger(size) || size < history.length)
    throw new Error(
      `Size must be a whole number of at least ${history.length}: ${size}`,
    );
  const days: string[] = [];
  for (let date = start; date <= today; date = addDays(date, 1))
    days.push(date);

  const padded = [...history];
  const missing = size - history.length;
  for (let i = 0; i < missing; i++) {
    const date = days[Math.floor(i / 10) % days.length]!;
    const add = (row: NewEntry): void => {
      padded.push({ ...row, id: `tx-stress-${i}`, date, pending: false });
    };
    // Each pair of rows 0 and 1 in ten is one transfer, both on the same day.
    const paired = i % 10 < 2 && (i % 10 === 1 || i + 1 < missing);
    if (paired) {
      // Money goes there and back by turns, so balances stay where they were.
      const out = i % 10 === 0;
      const fromChecking = Math.floor(i / 10) % 2 === 0;
      add({
        account: out === fromChecking ? "checking" : "savings",
        cents: out ? -20_00 : 20_00,
        merchant: "Transfer",
        category: `TRANSFER_${out ? "OUT" : "IN"}/ACCOUNT_TRANSFER`,
      });
    } else
      add({
        account: "everyday",
        cents: i % 50 === 9 ? 1_00 : i % 3 === 0 ? -2_00 : -1_00,
        merchant: "Corner Coffee",
        category: "FOOD_AND_DRINK/COFFEE",
      });
  }
  // The sort is stable, so rows keep their order within a day.
  return padded.sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : 0,
  );
}

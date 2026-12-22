import type {
  AccessToken,
  BankTransaction,
  Connector,
  Page,
  MockBank,
  MockOptions,
} from "../src/index.ts";
import { mockBank } from "../src/index.ts";

export const TODAY = "2026-12-22";
export const signal = new AbortController().signal;

export async function open(options: Partial<MockOptions> = {}) {
  const bank: MockBank = mockBank({ today: TODAY, seed: 7, ...options });
  const { connector } = bank;
  const { publicToken } = bank.completeLink();
  const { accessToken: token, itemId } = await connector.exchange(
    publicToken,
    signal,
  );
  return { bank, connector, token, itemId };
}

/** Every page from a cursor until there are no more. */
export async function pull(
  connector: Connector,
  token: AccessToken,
  cursor: string | null = null,
): Promise<{ pages: Page[]; cursor: string }> {
  const pages: Page[] = [];
  let at = cursor;
  for (;;) {
    const page = await connector.syncPage(token, at, signal);
    pages.push(page);
    at = page.nextCursor;
    if (!page.hasMore) return { pages, cursor: at };
  }
}

/** Applies pages in order: a row added on one page can be removed on a later one. */
export function apply(
  store: Map<string, BankTransaction>,
  pages: readonly Page[],
): Map<string, BankTransaction> {
  for (const page of pages) {
    for (const row of page.removed) store.delete(row.providerId);
    for (const row of [...page.added, ...page.modified])
      store.set(row.providerId, row);
  }
  return store;
}

export const added = (pages: readonly Page[]): BankTransaction[] =>
  pages.flatMap((page) => page.added);

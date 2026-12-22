// Collects every page and the day's picture before anything is written. No
// database transaction is held during these calls.
import {
  BankError,
  type AccessToken,
  type Connector,
  type Page,
} from "@budget-buddy/connectors";
import type { SyncBatch, SyncPage } from "@budget-buddy/db/sync";

const PAGE_LIMIT = 10_000;
export const PAGINATION_ATTEMPTS = 3;

export async function collectPages(
  connector: Connector,
  token: AccessToken,
  startCursor: string | null,
  signal: AbortSignal,
): Promise<SyncPage[]> {
  let attempt = 0;
  for (;;) {
    try {
      return await readPages(connector, token, startCursor, signal);
    } catch (error) {
      if (
        error instanceof BankError &&
        error.kind === "changedDuringPagination" &&
        attempt + 1 < PAGINATION_ATTEMPTS
      ) {
        attempt += 1;
        continue;
      }
      throw error;
    }
  }
}

async function readPages(
  connector: Connector,
  token: AccessToken,
  startCursor: string | null,
  signal: AbortSignal,
): Promise<SyncPage[]> {
  const pages: SyncPage[] = [];
  let cursor = startCursor;
  const seen = new Set<string>();
  for (let n = 0; n < PAGE_LIMIT; n++) {
    const page = await connector.syncPage(token, cursor, signal);
    pages.push(asPage(page));
    await new Promise((resolve) => setImmediate(resolve));
    if (!page.hasMore) return pages;
    if (seen.has(page.nextCursor))
      throw new Error("The bank repeated a sync cursor");
    seen.add(page.nextCursor);
    cursor = page.nextCursor;
  }
  throw new Error("The bank sent too many sync pages");
}

const asPage = (page: Page): SyncPage => ({
  added: page.added,
  modified: page.modified,
  removed: page.removed,
  nextCursor: page.nextCursor,
  hasMore: page.hasMore,
  history: page.history,
});

export async function collectBatch(
  connector: Connector,
  token: AccessToken,
  connectionId: string,
  startCursor: string | null,
  today: string,
  signal: AbortSignal,
): Promise<SyncBatch> {
  const pages = await collectPages(connector, token, startCursor, signal);
  const [accounts, portfolio, investments, status] = await Promise.all([
    connector.accounts(token, signal),
    connector.holdings(token, signal),
    connector.investmentHistory(token, today, signal),
    connector.status(token, signal),
  ]);
  const securities = new Map(
    [...portfolio.securities, ...investments.securities].map((row) => [
      row.providerSecurityId,
      row,
    ]),
  );
  return {
    connectionId,
    startCursor,
    pages,
    accounts,
    securities: [...securities.values()],
    holdings: portfolio.holdings,
    investments: investments.transactions,
    status: {
      institutionId: status.institutionId,
      institutionName: status.institutionName,
      consentExpiresAt: status.consentExpiresAt,
      error: status.error?.message ?? null,
    },
    today,
  };
}

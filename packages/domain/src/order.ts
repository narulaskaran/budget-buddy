// Ordering that does not depend on locale or input order.
export const compare = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;

export const byId = <T extends { id: string }>(items: readonly T[]): T[] =>
  [...items].sort((a, b) => compare(a.id, b.id));

export function indexById<T extends { id: string }>(
  items: readonly T[],
  what: string,
): Map<string, T> {
  const index = new Map<string, T>();
  for (const item of byId(items)) {
    if (index.has(item.id)) throw new Error(`Duplicate ${what} id: ${item.id}`);
    index.set(item.id, item);
  }
  return index;
}

/** Merchant names are compared ignoring case and surrounding space. */
export const merchantKey = (merchant: string): string =>
  merchant.trim().toLowerCase();

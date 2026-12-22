import type { Db } from "@budget-buddy/db/database";

/**
 * The one place for what follows every successful sync, the demo household's
 * first one included: rules (item 18) and then recurring detection (item 16)
 * are called here once they exist. Both write, so keep them synchronous.
 */
export function afterSync(_db: Db, _today: string) {}

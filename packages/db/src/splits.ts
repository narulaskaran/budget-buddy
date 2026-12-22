import { edit, type Actor } from "./audit.ts";
import type { Db } from "./database.ts";
import type { Split } from "@budget-buddy/domain";
export function replaceSplits(
  db: Db,
  id: string,
  parts: Split[],
  actor: Actor = { actor: "user" },
) {
  if (!parts.length) throw Error("A split needs at least one part");
  return edit(db, actor, [{ entity: "transactions", rowId: id, parts }]);
}

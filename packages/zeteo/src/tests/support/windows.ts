import type { ListWindow } from "../../utils/cursor.js";

/** A list window by hand: the rows matching `where`, in `orderBy` order, `limit` of them (and one more, as the lists read). */
export const windowOf = (
  where: Record<string, unknown> = {},
  limit = 50,
  orderBy: Record<string, "asc" | "desc">[] = [{ id: "asc" }]
): ListWindow => ({ where, orderBy, take: limit + 1, countWhere: where });

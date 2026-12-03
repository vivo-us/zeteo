import type { Page } from "./types/common.js";
import { ZeteoError } from "./errors.js";

export async function* paginate<T, O extends { cursor?: string }>(
  list: (options: O) => Promise<Page<T>>,
  options?: O
): AsyncGenerator<T> {
  let cursor = options?.cursor;
  do {
    const sent = cursor;
    const page = await list({ ...options, cursor } as O);
    yield* page.data;
    cursor = page.nextCursor ?? undefined;
    if (cursor !== undefined && cursor === sent) {
      throw new ZeteoError("nextCursor repeats the cursor just sent", {
        status: null,
        code: "pagination_stuck",
      });
    }
  } while (cursor !== undefined);
}

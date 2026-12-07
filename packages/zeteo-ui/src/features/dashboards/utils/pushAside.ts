// Widening a panel in Edit layout: the panels it runs into on its right move
// right with it while the row has room, instead of dropping below it.

interface Placed {
  i: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

const overlaps = (a: Placed, b: Placed) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * The new `x` of each panel to move so that `resized`, widened from
 * `startRight` (its right edge when the resize began), overlaps nothing on
 * its right: each panel it runs into moves to its right edge, and so on along
 * the row. Panels it runs into by growing taller are left alone, as are those
 * below it. `null` when a panel would have to leave the grid (or, in a
 * layout that already overlaps, one starting left of its pusher is in the
 * way): the grid then makes room below, as it would without this.
 */
export const pushRight = (
  items: readonly Placed[],
  resized: string,
  startRight: number,
  cols: number
): Map<string, number> | null => {
  const at = new Map(items.map((item) => [item.i, { ...item }]));
  const from = at.get(resized);
  if (!from) return null;
  const moved = new Map<string, number>();
  const queue: Placed[] = [from];
  // Each panel moves at most once per push it receives; this bounds a bad layout.
  let steps = items.length * items.length;
  while (queue.length > 0) {
    if (--steps < 0) return null;
    const pusher = queue.shift()!;
    for (const other of at.values()) {
      if (other.i === pusher.i || other.i === resized) continue;
      if (!overlaps(pusher, other)) continue;
      if (pusher === from && other.x < startRight) continue;
      if (pusher !== from && other.x < pusher.x) return null;
      const x = pusher.x + pusher.w;
      if (x + other.w > cols) return null;
      other.x = x;
      moved.set(other.i, x);
      queue.push(other);
    }
  }
  return moved;
};

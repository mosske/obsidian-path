/**
 * A* pathfinding over the tile grid (Milestone 4, §2h).
 *
 * Pure + deterministic: the caller supplies a walkability predicate (tile coords
 * in, boolean out), so the same search powers tap-to-move today and the
 * solidity-aware routing of Milestone 6 (trees / rivers / mountains) without
 * any change here. Cardinal (4-way) movement only, matching the turn-based step
 * grid (`stepTowards` moves exactly one orthogonal tile per action).
 *
 * Kept dependency-free (no Phaser) so it can be unit-tested under node and reused
 * by any future system that needs tile routing.
 */

/** A tile coordinate (integer grid indices). */
export interface Tile {
  tx: number;
  tz: number;
}

/** Walkability probe: is tile (tx, tz) passable? (M6 supplies real collision.) */
export type WalkabilityFn = (tx: number, tz: number) => boolean;

/** The four cardinal neighbours (order is irrelevant to A*). */
const DIRS: readonly Tile[] = [
  { tx: 1, tz: 0 },
  { tx: -1, tz: 0 },
  { tx: 0, tz: 1 },
  { tx: 0, tz: -1 },
];

/** Stable map key for a tile. */
const key = (tx: number, tz: number): string => `${tx},${tz}`;

/**
 * Find a path from the start tile to the goal tile with A* (Manhattan heuristic,
 * unit edge costs). Returns the tiles to step through **excluding the start** —
 * the first entry is the next tile to walk onto — or `null` when the goal is
 * unwalkable, unreachable, or the search exceeded `maxNodes` (a runaway guard so
 * a pathological map can never freeze the frame).
 *
 * The start tile is assumed walkable (the player stands somewhere); if it isn't,
 * the search still runs and simply won't originate from a blocked cell.
 */
export function findPath(
  startTx: number,
  startTz: number,
  goalTx: number,
  goalTz: number,
  isWalkable: WalkabilityFn,
  maxNodes = 4000,
): Tile[] | null {
  if (startTx === goalTx && startTz === goalTz) return [];
  if (!isWalkable(goalTx, goalTz)) return null;

  const startKey = key(startTx, startTz);
  const goalKey = key(goalTx, goalTz);
  const open: Tile[] = [{ tx: startTx, tz: startTz }];
  const gScore = new Map<string, number>([[startKey, 0]]);
  const fScore = new Map<string, number>([
    [startKey, Math.abs(startTx - goalTx) + Math.abs(startTz - goalTz)],
  ]);
  const cameFrom = new Map<string, string>();
  const closed = new Set<string>();

  let expanded = 0;
  while (open.length > 0 && expanded < maxNodes) {
    // Pop the open tile with the lowest fScore (linear scan — the open set stays
    // small for the tile distances this game routes over).
    let bestIdx = 0;
    let bestF = fScore.get(key(open[0].tx, open[0].tz)) ?? Infinity;
    for (let i = 1; i < open.length; i++) {
      const f = fScore.get(key(open[i].tx, open[i].tz)) ?? Infinity;
      if (f < bestF) {
        bestF = f;
        bestIdx = i;
      }
    }
    const current = open.splice(bestIdx, 1)[0];
    const ck = key(current.tx, current.tz);

    if (ck === goalKey) {
      // Reconstruct goal -> start, then flip to start -> goal (minus the start).
      const path: Tile[] = [];
      let k: string | undefined = ck;
      while (k !== undefined && k !== startKey) {
        const [tx, tz] = k.split(",").map(Number);
        path.push({ tx, tz });
        k = cameFrom.get(k);
      }
      path.reverse();
      return path;
    }

    closed.add(ck);
    expanded++;
    const g = gScore.get(ck) ?? Infinity;
    for (const d of DIRS) {
      const nx = current.tx + d.tx;
      const nz = current.tz + d.tz;
      const nk = key(nx, nz);
      if (closed.has(nk) || !isWalkable(nx, nz)) continue;
      const tentative = g + 1;
      if (tentative < (gScore.get(nk) ?? Infinity)) {
        cameFrom.set(nk, ck);
        gScore.set(nk, tentative);
        fScore.set(nk, tentative + Math.abs(nx - goalTx) + Math.abs(nz - goalTz));
        if (!open.some((o) => o.tx === nx && o.tz === nz)) open.push({ tx: nx, tz: nz });
      }
    }
  }
  return null;
}
/**
 * Spiral outward from (tx, tz) until a walkable tile is found — deterministic
 * ring scan (Chebyshev rings, 1..maxRadius). Used when a tap lands on an
 * impassable tile (deep river, peak, tree): the walk retargets to the nearest
 * open ground instead of silently refusing the tap (Milestone 6, §2h).
 */
export function nearestWalkableTile(
  tx: number,
  tz: number,
  maxRadius: number,
  isWalkable: WalkabilityFn,
): Tile | null {
  if (isWalkable(tx, tz)) return { tx, tz };
  for (let r = 1; r <= maxRadius; r++) {
    // Walk the square ring of radius r: top edge, then sides, then bottom.
    for (let dx = -r; dx <= r; dx++) {
      if (isWalkable(tx + dx, tz - r)) return { tx: tx + dx, tz: tz - r };
      if (r > 0 && isWalkable(tx + dx, tz + r)) return { tx: tx + dx, tz: tz + r };
    }
    for (let dz = -r + 1; dz <= r - 1; dz++) {
      if (isWalkable(tx - r, tz + dz)) return { tx: tx - r, tz: tz + dz };
      if (isWalkable(tx + r, tz + dz)) return { tx: tx + r, tz: tz + dz };
    }
  }
  return null;
}

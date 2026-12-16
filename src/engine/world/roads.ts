/**
 * Roads (Part B, §2i B2) — the hierarchical road network that ties the
 * settlements together: wide **stone** mains between cities, narrower **dirt**
 * branches spurring from every town/village (and the home town) to its
 * nearest city, plus the footpath from the tutorial glade to the home town.
 *
 * Routing runs on the world's own walkability (the solidity query WITH the
 * site structure map, WITHOUT road info — roads clear props but never open
 * ground that was impassable before, and they are painted AFTER routing so
 * they can never affect the routing that created them). Every route is a
 * heap-backed A* over the 4-directional tile grid, anchored at each
 * settlement's road anchor: its south gate (the fence gap for walled cities)
 * when walkable, otherwise the first walkable tile spiraling outward from
 * the gate — so natural terrain can never seal a settlement out of the
 * network.
 *
 * Pure + deterministic + Phaser-free.
 */

import type { Settlement, SettlementKind } from "./settlements";
import type { RoadKind } from "./solidity";
import { nearestWalkableTile, type Tile, type WalkabilityFn } from "./pathfind";

/** One routed road: its endpoints, surface, and the tiles it paints. */
export interface RoadRoute {
  /** Node id at each end ("start" = the home town, else a settlement id). */
  from: string;
  to: string;
  kind: RoadKind;
  /** Route tiles (excluding both gate endpoints). */
  tiles: Tile[];
}

/** The full network for one world (rebuilt whenever the town/seed changes). */
export interface RoadNetwork {
  /** Successfully routed segments (failed routes are dropped, never faked). */
  routes: RoadRoute[];
  /** O(1) surface lookup for tile (tx, tz); null = no road there. */
  roadAt(tx: number, tz: number): RoadKind | null;
  /** Total painted road tiles (diagnostics). */
  tileCount: number;
}

// --- Routing -------------------------------------------------------------------

/** Numeric tile packing — collision-free within ±4096 tiles (routes never
 * leave the glade's reachable neighborhood, a few hundred tiles at most). */
function pack(tx: number, tz: number): number {
  return (tx + 4096) * 8192 + (tz + 4096);
}

const DIRS: readonly [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/** Binary min-heap keyed on f-score (the linear-scan open list in pathfind.ts
 * is tuned for short player taps; road routes span continents). */
class MinHeap {
  private readonly a: { k: number; tx: number; tz: number; f: number }[] = [];

  get size(): number {
    return this.a.length;
  }

  push(n: { k: number; tx: number; tz: number; f: number }): void {
    const a = this.a;
    a.push(n);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].f <= a[i].f) break;
      const tmp = a[p];
      a[p] = a[i];
      a[i] = tmp;
      i = p;
    }
  }

  pop(): { k: number; tx: number; tz: number; f: number } | undefined {
    const a = this.a;
    if (a.length === 0) return undefined;
    const top = a[0];
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l].f < a[m].f) m = l;
        if (r < a.length && a[r].f < a[m].f) m = r;
        if (m === i) break;
        const tmp = a[m];
        a[m] = a[i];
        a[i] = tmp;
        i = m;
      }
    }
    return top;
  }
}

/**
 * Heap-backed A* (Manhattan, 4-directional, unit costs) for long road routes.
 * Returns the tiles to walk **excluding the start** — the first entry is the
 * next tile after the origin gate — or null when the goal is unwalkable,
 * unreachable, or the node budget ran out.
 */
export function routePath(
  start: Tile,
  goal: Tile,
  isWalkable: WalkabilityFn,
  maxNodes = 30000,
): Tile[] | null {
  if (start.tx === goal.tx && start.tz === goal.tz) return [];
  if (!isWalkable(goal.tx, goal.tz)) return null;

  const startK = pack(start.tx, start.tz);
  const goalK = pack(goal.tx, goal.tz);
  const gScore = new Map<number, number>([[startK, 0]]);
  const cameFrom = new Map<number, number>();
  const closed = new Set<number>();
  const heap = new MinHeap();
  heap.push({
    k: startK,
    tx: start.tx,
    tz: start.tz,
    f: Math.abs(start.tx - goal.tx) + Math.abs(start.tz - goal.tz),
  });

  let expanded = 0;
  while (heap.size > 0 && expanded < maxNodes) {
    const cur = heap.pop();
    if (!cur) break;
    if (closed.has(cur.k)) continue;
    if (cur.k === goalK) {
      // Reconstruct goal -> start, then flip to start -> goal (minus start).
      const path: Tile[] = [];
      let k: number | undefined = cur.k;
      while (k !== undefined && k !== startK) {
        path.push({ tx: Math.floor(k / 8192) - 4096, tz: (k % 8192) - 4096 });
        k = cameFrom.get(k);
      }
      path.reverse();
      return path;
    }
    closed.add(cur.k);
    expanded++;
    const g = gScore.get(cur.k) ?? Infinity;
    for (const [dx, dz] of DIRS) {
      const nx = cur.tx + dx;
      const nz = cur.tz + dz;
      const nk = pack(nx, nz);
      if (closed.has(nk) || !isWalkable(nx, nz)) continue;
      const tentative = g + 1;
      if (tentative < (gScore.get(nk) ?? Infinity)) {
        gScore.set(nk, tentative);
        cameFrom.set(nk, cur.k);
        heap.push({
          k: nk,
          tx: nx,
          tz: nz,
          f: tentative + Math.abs(nx - goal.tx) + Math.abs(nz - goal.tz),
        });
      }
    }
  }
  return null;
}

// --- Network building -----------------------------------------------------------

/** A network node: the home town or a settlement, with its site radius. */
interface Node {
  tx: number;
  tz: number;
  r: number;
  kind: SettlementKind | "start";
}

/**
 * Build the road network for a world: stone mains between cities (a Prim MST
 * over the city graph — every city reachable from every other over stone),
 * dirt branches from each town/village and the home town to their nearest
 * city, and the glade footpath to the home town.
 *
 * `walkable` must be the world's PRE-ROAD walkability (solidity with the site
 * structure map, no road info): roads clear props but never create ground
 * that was impassable, so routing on the raw world is exactly right.
 */
export function buildRoadNetwork(
  settlements: Settlement[],
  startTown: { tx: number; tz: number },
  walkable: WalkabilityFn,
): RoadNetwork {
  // Local memo: routes revisit the same tiles across segments and the
  // walkability probe is the expensive part. Dies with the network.
  const memo = new Map<number, boolean>();
  const canWalk = (tx: number, tz: number): boolean => {
    const k = pack(tx, tz);
    let v = memo.get(k);
    if (v === undefined) {
      v = walkable(tx, tz);
      memo.set(k, v);
    }
    return v;
  };

  // --- Nodes + gates -----------------------------------------------------------
  const nodes = new Map<string, Node>();
  nodes.set("start", { tx: startTown.tx, tz: startTown.tz, r: 7, kind: "start" });
  for (const s of settlements) {
    nodes.set(s.id, { tx: s.tx, tz: s.tz, r: s.radius, kind: s.kind });
  }

  /**
   * A node's road anchor: its south-gate tile when walkable, otherwise the
   * first walkable tile found by spiraling outward from the gate (south edge
   * first, then rings up to 12 tiles out). The old code anchored routes at
   * the gate tile alone with a radius-4 fallback — when natural terrain
   * sealed the ground just outside the gate, the route was trapped inside
   * the settlement pocket and the WHOLE edge died (measured on the sim
   * harness: 11/163 edges dropped, cascading into disconnected clusters).
   * Anchoring on natural walkable ground around the settlement fixes that;
   * the road still ends at the settlement's doorstep.
   */
  const anchor = (id: string): Tile | null => {
    const n = nodes.get(id);
    if (!n) return null;
    const gx = n.tx;
    const gz = n.tz + n.r;
    if (canWalk(gx, gz)) return { tx: gx, tz: gz };
    for (let ring = 1; ring <= 12; ring++) {
      // Fixed scan order per ring: south edge (the gate side) first, then
      // the west/east columns, then the north edge — deterministic ties.
      for (let dx = -ring; dx <= ring; dx++) {
        if (canWalk(gx + dx, gz + ring)) return { tx: gx + dx, tz: gz + ring };
      }
      for (let dz = -ring + 1; dz <= ring - 1; dz++) {
        if (canWalk(gx - ring, gz + dz)) return { tx: gx - ring, tz: gz + dz };
        if (canWalk(gx + ring, gz + dz)) return { tx: gx + ring, tz: gz + dz };
      }
      for (let dx = -ring; dx <= ring; dx++) {
        if (canWalk(gx + dx, gz - ring)) return { tx: gx + dx, tz: gz - ring };
      }
    }
    return null;
  };

  // --- Edges ---------------------------------------------------------------------
  const cityIds = settlements.filter((s) => s.kind === "city").map((s) => s.id);
  const edges: { from: string; to: string; kind: RoadKind }[] = [];

  const dist = (a: Node, b: Node): number => {
    const dx = a.tx - b.tx;
    const dz = a.tz - b.tz;
    return Math.sqrt(dx * dx + dz * dz);
  };

  // Stone backbone: Prim MST over the cities (empty when < 2 cities).
  if (cityIds.length >= 2) {
    const inTree = new Set<string>([cityIds[0]]);
    const remaining = new Set(cityIds.slice(1));
    while (remaining.size > 0) {
      let bestA: string | null = null;
      let bestB: string | null = null;
      let bestD = Infinity;
      for (const a of inTree) {
        for (const b of remaining) {
          const d = dist(nodes.get(a)!, nodes.get(b)!);
          if (d < bestD) {
            bestD = d;
            bestA = a;
            bestB = b;
          }
        }
      }
      if (bestA === null || bestB === null) break;
      edges.push({ from: bestA, to: bestB, kind: "stone" });
      inTree.add(bestB);
      remaining.delete(bestB);
    }
  }

  // Dirt branches: every non-city node (towns, villages, the home town) hooks
  // to its nearest city — or, when the world has no cities, to the nearest
  // settlement of any kind (degraded but connected).
  const anchorIds = cityIds.length > 0 ? cityIds : [...nodes.keys()].filter((id) => id !== "start");
  for (const [id, n] of nodes) {
    if (n.kind === "city") continue; // cities are covered by the backbone
    let best: string | null = null;
    let bestD = Infinity;
    for (const aid of anchorIds) {
      if (aid === id) continue;
      const d = dist(n, nodes.get(aid)!);
      if (d < bestD) {
        bestD = d;
        best = aid;
      }
    }
    if (best !== null) edges.push({ from: id, to: best, kind: "dirt" });
  }

  // --- Route every edge ----------------------------------------------------------
  const surfaces = new Map<number, RoadKind>(); // packed tile -> surface
  const routes: RoadRoute[] = [];

  const paint = (path: Tile[], kind: RoadKind): void => {
    for (const t of path) {
      const k = pack(t.tx, t.tz);
      // Stone wins overlaps (mains overwrite branch tiles); dirt paints fresh
      // tiles and never repaints an existing stone surface.
      if (kind === "stone") surfaces.set(k, "stone");
      else if (surfaces.get(k) !== "stone") surfaces.set(k, "dirt");
    }
  };

  const route = (fromId: string, toId: string, kind: RoadKind): void => {
    const a = anchor(fromId);
    const b = anchor(toId);
    if (!a || !b) return; // no walkable ground around a settlement: drop honestly
    if (a.tx === b.tx && a.tz === b.tz) return; // degenerate: same tile
    // Budget: 30k nodes first; a 200k retry before dropping the edge — long
    // inter-city mains can legitimately need the extra expansion.
    let path = routePath(a, b, canWalk);
    if (!path) path = routePath(a, b, canWalk, 200000);
    if (!path) return; // unreachable within budget: drop the route, stay honest
    routes.push({ from: fromId, to: toId, kind, tiles: path });
    paint(path, kind);
  };

  for (const e of edges) {
    route(e.from, e.to, e.kind);
  }

  // The glade footpath: a dirt spur from the tutorial glade's south edge to
  // the home town's gate — the first road the hero ever sees.
  const gladeEnd = nearestWalkableTile(0, 10, 6, canWalk);
  const startAnchor = anchor("start");
  if (gladeEnd && startAnchor) {
    const path = routePath(gladeEnd, startAnchor, canWalk);
    if (path) {
      routes.push({ from: "glade", to: "start", kind: "dirt", tiles: path });
      paint(path, "dirt");
    }
  }

  return {
    routes,
    roadAt(tx: number, tz: number): RoadKind | null {
      return surfaces.get(pack(tx, tz)) ?? null;
    },
    tileCount: surfaces.size,
  };
}
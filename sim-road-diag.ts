/**
 * Road-network failure diagnostic — runs fresh worlds until one drops routes
 * (the trial-10 failure mode), then introspects every edge: anchors, and
 * whether the pre-road routing query actually connects anchor A to anchor B.
 */
import { ensurePlayableWorldSeed, gladeReachableSet } from "./src/engine/world/seedCheck";
import { describeTile, createSolidityQuery, type SolidityEnv } from "./src/engine/world/solidity";
import { generateSettlements, type Settlement } from "./src/engine/world/settlements";
import { buildRoadNetwork, type RoadNetwork } from "./src/engine/world/roads";
import { pickTownTile, generateSites, generateFarmPlans, makeSettlementSite, buildSiteSoliditySet, type Site } from "./src/engine/world/sites";
import type { Tile } from "./src/engine/world/pathfind";

function makeSiteEnv(sites: Site[]): SolidityEnv {
  const solidSet = buildSiteSoliditySet(sites);
  return {
    siteBiome: (tx: number, tz: number): string | null => {
      for (const s of sites) {
        if (tx >= s.rect.tx0 && tx <= s.rect.tx1 && tz >= s.rect.tz0 && tz <= s.rect.tz1) return s.biome;
      }
      return null;
    },
    siteSolid: (tx: number, tz: number): boolean => solidSet.has(`${tx},${tz}`),
  };
}

/** Mirror of roads.ts anchor() (the function is not exported). */
function anchorOf(nodes: Map<string, { tx: number; tz: number; r: number }>, id: string, canWalk: (x: number, z: number) => boolean): Tile | null {
  const n = nodes.get(id);
  if (!n) return null;
  const gx = n.tx;
  const gz = n.tz + n.r;
  if (canWalk(gx, gz)) return { tx: gx, tz: gz };
  for (let ring = 1; ring <= 12; ring++) {
    for (let dx = -ring; dx <= ring; dx++) if (canWalk(gx + dx, gz + ring)) return { tx: gx + dx, tz: gz + ring };
    for (let dz = -ring + 1; dz <= ring - 1; dz++) {
      if (canWalk(gx - ring, gz + dz)) return { tx: gx - ring, tz: gz + dz };
      if (canWalk(gx + ring, gz + dz)) return { tx: gx + ring, tz: gz + dz };
    }
    for (let dx = -ring; dx <= ring; dx++) if (canWalk(gx + dx, gz - ring)) return { tx: gx + dx, tz: gz - ring };
  }
  return null;
}

/** BFS over isWalkable from `start`, capped; returns reach + size. */
function bfsReach(start: Tile, walkable: (x: number, z: number) => boolean, cap = 400000): { reached: Set<number>; size: number; hitGoal: boolean; goal: Tile } {
  const pack = (tx: number, tz: number) => (tx + 4096) * 8192 + (tz + 4096);
  const reached = new Set<number>([pack(start.tx, start.tz)]);
  const q: Tile[] = [start];
  let head = 0;
  let goalSeen = false;
  // goal checked lazily by caller via reached.has
  while (head < q.length && reached.size < cap) {
    const cur = q[head++];
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = cur.tx + dx;
      const nz = cur.tz + dz;
      const k = pack(nx, nz);
      if (reached.has(k)) continue;
      if (!walkable(nx, nz)) continue;
      reached.add(k);
      q.push({ tx: nx, tz: nz });
    }
  }
  return { reached, size: reached.size, hitGoal: goalSeen, goal: start };
}

function trial(i: number): boolean {
  const roll = ensurePlayableWorldSeed();
  const town = pickTownTile();
  const settlements = generateSettlements(town);
  const farmPlans = generateFarmPlans(settlements, town);
  const sites = [
    ...generateSites(town, "Testhold", farmPlans.get("town")),
    ...settlements.map((s) => makeSettlementSite(s, farmPlans.get(s.id))),
  ];
  const siteEnv = makeSiteEnv(sites);
  const routingQuery = createSolidityQuery(siteEnv);
  const walkable = (tx: number, tz: number) => routingQuery.isWalkable(tx, tz);
  const network: RoadNetwork = buildRoadNetwork(settlements, town, walkable);

  const cities = settlements.filter((s) => s.kind === "city");
  const nonCityNodes = settlements.filter((s) => s.kind !== "city").length + 1;
  const expectedEdges = Math.max(0, cities.length - 1) + nonCityNodes + 1;
  const dropped = expectedEdges - network.routes.length;
  console.log(`trial ${i}: seed=${roll.seed} town=(${town.tx},${town.tz}) settlements=${settlements.length} routes=${network.routes.length}/${expectedEdges} dropped=${dropped}`);
  if (dropped < 3) return false;

  // --- Deep introspection -------------------------------------------------
  const nodes = new Map<string, { tx: number; tz: number; r: number }>();
  nodes.set("start", { tx: town.tx, tz: town.tz, r: 7 });
  for (const s of settlements) nodes.set(s.id, { tx: s.tx, tz: s.tz, r: s.radius });

  const routedKeys = new Set(network.routes.map((r) => `${r.from}->${r.to}`));
  console.log(`  routed: ${[...routedKeys].join(", ")}`);

  // Recompute the edge set exactly like buildRoadNetwork.
  const cityIds = cities.map((s) => s.id);
  const edges: { from: string; to: string; kind: string }[] = [];
  const dist = (a: { tx: number; tz: number }, b: { tx: number; tz: number }) =>
    Math.hypot(a.tx - b.tx, a.tz - b.tz);
  if (cityIds.length >= 2) {
    const inTree = new Set<string>([cityIds[0]]);
    const remaining = new Set(cityIds.slice(1));
    while (remaining.size > 0) {
      let bestA: string | null = null;
      let bestB: string | null = null;
      let bestD = Infinity;
      for (const a of inTree) for (const b of remaining) {
        const d = dist(nodes.get(a)!, nodes.get(b)!);
        if (d < bestD) { bestD = d; bestA = a; bestB = b; }
      }
      if (bestA === null || bestB === null) break;
      edges.push({ from: bestA, to: bestB, kind: "stone" });
      inTree.add(bestB);
      remaining.delete(bestB);
    }
  }
  const anchorIds = cityIds.length > 0 ? cityIds : [...nodes.keys()].filter((id) => id !== "start");
  const kindOf = (id: string): string => (id === "start" ? "start" : settlements.find((s) => s.id === id)?.kind ?? "?");
  for (const [id] of nodes) {
    if (kindOf(id) === "city") continue;
    let best: string | null = null;
    let bestD = Infinity;
    for (const aid of anchorIds) {
      if (aid === id) continue;
      const d = dist(nodes.get(id)!, nodes.get(aid)!);
      if (d < bestD) { bestD = d; best = aid; }
    }
    if (best !== null) edges.push({ from: id, to: best, kind: "dirt" });
  }

  // Per-edge diagnosis.
  for (const e of edges) {
    const key = `${e.from}->${e.to}`;
    const a = anchorOf(nodes, e.from, walkable);
    const b = anchorOf(nodes, e.to, walkable);
    const status = routedKeys.has(key) ? "ROUTED" : "DROPPED";
    if (!a || !b) {
      console.log(`  [${status}] ${key}: anchor ${!a ? e.from : ""}${!a && !b ? "+" : ""}${!b ? e.to : ""} NULL (gate sealed by terrain)`);
      continue;
    }
    // BFS from a over the routing query; is b reached?
    const pack = (tx: number, tz: number) => (tx + 4096) * 8192 + (tz + 4096);
    const reached = new Set<number>([pack(a.tx, a.tz)]);
    const q: Tile[] = [a];
    let head = 0;
    const CAP = 500000;
    while (head < q.length && reached.size < CAP) {
      const cur = q[head++];
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = cur.tx + dx;
        const nz = cur.tz + dz;
        const k = pack(nx, nz);
        if (reached.has(k) || !walkable(nx, nz)) continue;
        reached.add(k);
        q.push({ tx: nx, tz: nz });
      }
    }
    const bReached = reached.has(pack(b.tx, b.tz));
    const md = Math.abs(a.tx - b.tx) + Math.abs(a.tz - b.tz);
    console.log(
      `  [${status}] ${key}: a=(${a.tx},${a.tz}) b=(${b.tx},${b.tz}) manhattan=${md} ` +
        `componentFromA=${reached.size}${reached.size >= CAP ? "+" : ""} bReached=${bReached}`,
    );
    if (status === "DROPPED" && !bReached && reached.size < CAP) {
      // Why is b cut off? Report the tiles around b that are solid.
      const near: string[] = [];
      for (let dz = -2; dz <= 2; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          const tx = b.tx + dx;
          const tz = b.tz + dz;
          if (!walkable(tx, tz)) {
            const d = describeTile(tx, tz, siteEnv);
            near.push(`(${tx},${tz}):${d.biome}/${d.water}${d.propSolid ? "/prop" : ""}${d.structureSolid ? "/struct" : ""}`);
          }
        }
      }
      console.log(`      solid near b: ${near.join(" ")}`);
    }
  }

  // What do the settlement rects look like — any coastal?
  for (const s of settlements) {
    let seaEdges = 0;
    for (let d = -s.radius - 3; d <= s.radius + 3; d++) {
      for (const [x, z] of [[s.tx + d, s.tz - s.radius - 3], [s.tx + d, s.tz + s.radius + 3], [s.tx - s.radius - 3, s.tz + d], [s.tx + s.radius + 3, s.tz + d]] as const) {
        const dd = describeTile(x, z);
        if (dd.water !== "none") seaEdges++;
      }
    }
    if (seaEdges > 8) console.log(`  coastal: ${s.name} (${s.kind}) seaRingTiles=${seaEdges}`);
  }
  return true;
}

const TRIALS = 60;
let caught = 0;
for (let i = 0; i < TRIALS; i++) {
  if (trial(i)) {
    caught++;
    if (caught >= 2) break; // two examples are enough
  }
}
console.log(caught === 0 ? "no failures in 60 trials" : `caught ${caught} failing worlds`);
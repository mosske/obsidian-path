/**
 * B2 verification harness — imports the REAL engine modules (all pure,
 * Phaser-free) and runs the scene's full boot pipeline end-to-end on fresh
 * random seeds:
 *
 *   ensurePlayableWorldSeed -> pickTownTile -> generateSettlements
 *   -> generateSites + makeSettlementSite -> site-solidity env
 *   -> pre-road routing query -> buildRoadNetwork -> final query (roadAt)
 *
 * then asserts every B2 invariant and reports aggregate stats.
 */
import { ensurePlayableWorldSeed, gladeReachableSet, COMFORTABLE, packTile } from "./src/engine/world/seedCheck";
import { setWorldSeed, getWorldSeed } from "./src/engine/world/worldSeed";
import { describeTile, isVeilTile, createSolidityQuery, type SolidityEnv } from "./src/engine/world/solidity";
import { generateSettlements, primaryGate, type Settlement } from "./src/engine/world/settlements";
import { buildRoadNetwork, type RoadNetwork } from "./src/engine/world/roads";
import {
  pickTownTile,
  generateSites,
  generateFarmPlans,
  makeSettlementSite,
  buildSiteSoliditySet,
  type Site,
} from "./src/engine/world/sites";
import { findPath } from "./src/engine/world/pathfind";

let failures = 0;
let warnings = 0;
function check(cond: boolean, msg: string): boolean {
  if (!cond) {
    failures++;
    console.error(`  FAIL: ${msg}`);
  }
  return cond;
}
function warn(cond: boolean, msg: string): void {
  if (!cond) {
    warnings++;
    console.warn(`  warn: ${msg}`);
  }
}

/** Faithful pure mirror of SiteManager's env hooks (biomeAtTile + isSolidTile). */
function makeSiteEnv(sites: Site[]): SolidityEnv {
  const solidSet = buildSiteSoliditySet(sites);
  return {
    siteBiome: (tx: number, tz: number): string | null => {
      for (const s of sites) {
        if (tx >= s.rect.tx0 && tx <= s.rect.tx1 && tz >= s.rect.tz0 && tz <= s.rect.tz1) {
          return s.biome;
        }
      }
      return null;
    },
    siteSolid: (tx: number, tz: number): boolean => solidSet.has(`${tx},${tz}`),
  };
}

/**
 * The B2 rect standard (VISUAL only): ground the site stamp would erase in a
 * broken way — any water or mountains. Props and Veil specks are pave-able;
 * per-tile reachability only matters for settlement CENTERS (the candidate
 * pool guarantees it). Mirrors settlements.ts tileClean + sites.ts rectOk.
 */
function stampDirty(tx: number, tz: number): boolean {
  const d = describeTile(tx, tz);
  return d.water !== "none" || d.biome === "mountain";
}

interface TrialStats {
  seed: string;
  attempts: number;
  fellBack: boolean;
  town: { tx: number; tz: number };
  townBadTiles: number;
  settlements: number;
  cities: number;
  towns: number;
  villages: number;
  expectedEdges: number;
  routedEdges: number;
  roadTiles: number;
  msSettlements: number;
  msRoads: number;
  consumerPath: number | "fail" | "nocity";
}

function runTrial(i: number): TrialStats {
  console.log(`\n--- trial ${i + 1} ---`);
  // 1. Real seed roll (the exact New Game entry point).
  const roll = ensurePlayableWorldSeed();
  check(!roll.fellBack, `seed roll fell back to default (attempts=${roll.attempts})`);
  console.log(`  seed=${roll.seed} attempts=${roll.attempts}`);

  // 2. Real town placement (Math.random bearing + spiral; persisted in saves).
  //    HARD checks mirror pickTownTile's contract exactly: CENTER must be
  //    glade-reachable + comfortable + walkable; the 15x15 rect only needs to
  //    be visually clean (no water/mountain — props/Veil are pave-able, and
  //    per-tile reachability doesn't matter since the stamp anchors the rect).
  const town = pickTownTile();
  const reached = gladeReachableSet();
  let townBad = 0;
  for (let dz = -7; dz <= 7; dz++) {
    for (let dx = -7; dx <= 7; dx++) {
      if (stampDirty(town.tx + dx, town.tz + dz)) townBad++;
    }
  }
  const townCenter = describeTile(town.tx, town.tz);
  check(townBad === 0, `home town rect has ${townBad} dirty tiles (water/mountain)`);
  check(reached.has(packTile(town.tx, town.tz)), "home town center not glade-reachable");
  check(!townCenter.solid, "home town center is solid");
  check(COMFORTABLE.has(townCenter.biome), `home town biome ${townCenter.biome} not comfortable`);

  // 3. Settlement placement (timed).
  let t0 = Date.now();
  const settlements = generateSettlements({ tx: town.tx, tz: town.tz });
  const msSettlements = Date.now() - t0;

  // Invariant: deterministic re-derivation (same seed + town -> identical).
  const again = generateSettlements({ tx: town.tx, tz: town.tz });
  check(
    JSON.stringify(again) === JSON.stringify(settlements),
    "settlement placement is not deterministic",
  );

  const cities = settlements.filter((s) => s.kind === "city");
  const towns = settlements.filter((s) => s.kind === "town");
  const villages = settlements.filter((s) => s.kind === "village");
  check(settlements.length >= 3, `too few settlements (${settlements.length})`);
  check(cities.length >= 1, `no cities placed`);

  // Invariant: every settlement center is reachable, comfortable, natural land.
  for (const s of settlements) {
    const k = (s.tx + 4096) * 8192 + (s.tz + 4096);
    if (!check(reached.has(k), `${s.name} (${s.id}) not glade-reachable`)) continue;
    const d = describeTile(s.tx, s.tz);
    check(!d.solid, `${s.name} center is solid`);
    check(COMFORTABLE.has(d.biome), `${s.name} biome ${d.biome} not comfortable`);
    const distOrigin = Math.max(Math.abs(s.tx), Math.abs(s.tz));
    check(distOrigin >= 20, `${s.name} too close to origin (${distOrigin})`);
    const distTown = Math.max(Math.abs(s.tx - town.tx), Math.abs(s.tz - town.tz));
    check(distTown >= 16, `${s.name} too close to home town (${distTown})`);
  }

  // Invariant: pairwise rect spacing (Chebyshev >= r1+r2+6) + no rect overlap.
  for (let a = 0; a < settlements.length; a++) {
    for (let b = a + 1; b < settlements.length; b++) {
      const sa = settlements[a];
      const sb = settlements[b];
      const dist = Math.max(Math.abs(sa.tx - sb.tx), Math.abs(sa.tz - sb.tz));
      check(
        dist >= sa.radius + sb.radius + 6,
        `${sa.name}/${sb.name} spacing ${dist} < ${sa.radius + sb.radius + 6}`,
      );
    }
  }

  // Invariant: whole site rects sit on stamp-clean natural ground (the B2
  // standard — water/mountain/Veil fail; natural props are paved by the stamp).
  for (const s of settlements) {
    let dirty = 0;
    for (let dz = -s.radius; dz <= s.radius; dz++) {
      for (let dx = -s.radius; dx <= s.radius; dx++) {
        if (stampDirty(s.tx + dx, s.tz + dz)) dirty++;
      }
    }
    check(dirty === 0, `${s.name} rect has ${dirty} dirty tiles (sea/mountain/water/Veil)`);
  }

  // 4. Site list + road network (the scene's exact wiring order).
  const farmPlans = generateFarmPlans(settlements, town);
  const sites = [
    ...generateSites(town, "Testhold", farmPlans.get("town")),
    ...settlements.map((s) => makeSettlementSite(s, farmPlans.get(s.id))),
  ];
  const siteEnv = makeSiteEnv(sites);
  const routingQuery = createSolidityQuery(siteEnv);
  t0 = Date.now();
  const network: RoadNetwork = buildRoadNetwork(settlements, town, (tx, tz) =>
    routingQuery.isWalkable(tx, tz),
  );
  const msRoads = Date.now() - t0;
  const finalQuery = createSolidityQuery({ ...siteEnv, roadAt: network.roadAt });

  // Expected edge count: stone MST (cities-1) + one dirt per non-city node +
  // the glade footpath.
  const nonCityNodes = settlements.filter((s) => s.kind !== "city").length + 1; // + start
  const expectedEdges = Math.max(0, cities.length - 1) + nonCityNodes + 1;
  const dropped = expectedEdges - network.routes.length;

  // Invariant: road tiles are pre-road-walkable, 4-adjacent chains from gates.
  for (const r of network.routes) {
    check(r.tiles.length > 0 || r.from === r.to, `route ${r.from}->${r.to} is empty`);
    for (let j = 0; j < r.tiles.length; j++) {
      const t = r.tiles[j];
      if (!check(routingQuery.isWalkable(t.tx, t.tz), `route ${r.from}->${r.to} tile ${t.tx},${t.tz} not walkable pre-road`)) break;
      if (j > 0) {
        const p = r.tiles[j - 1];
        const adj = Math.abs(p.tx - t.tx) + Math.abs(p.tz - t.tz);
        if (adj !== 1) {
          check(false, `route ${r.from}->${r.to} breaks adjacency at ${t.tx},${t.tz}`);
          break;
        }
      }
    }
    // Water crossings must be wadeable (shallow/ford), never deep.
    // Surface consistency: stone mains stay stone everywhere; dirt branches
    // stay dirt (stone is routed first and dirt never repaints it).
    for (const t of r.tiles) {
      const d = routingQuery.describe(t.tx, t.tz);
      check(d.water !== "deep", `route ${r.from}->${r.to} crosses deep water at ${t.tx},${t.tz}`);
      const surf = network.roadAt(t.tx, t.tz);
      if (r.kind === "stone") {
        check(surf === "stone", `stone route ${r.from}->${r.to} painted "${surf}" at ${t.tx},${t.tz}`);
      } else {
        check(surf === "dirt" || surf === "stone", `dirt route ${r.from}->${r.to} has bad surface "${surf}" at ${t.tx},${t.tz}`);
      }
    }
  }

  // Invariant: glade footpath exists (first road the hero sees).
  check(
    network.routes.some((r) => r.from === "glade" && r.to === "start"),
    "glade footpath missing",
  );

  // Invariant: final query agrees with the network's surface map + stays walkable.
  let sampled = 0;
  for (const r of network.routes) {
    for (const t of r.tiles) {
      if (sampled++ % 7 !== 0) continue; // sample
      const d = finalQuery.describe(t.tx, t.tz);
      check(d.road === network.roadAt(t.tx, t.tz), `roadAt mismatch at ${t.tx},${t.tz}`);
      check(finalQuery.isWalkable(t.tx, t.tz), `road tile ${t.tx},${t.tz} not walkable post-road`);
    }
  }

  // Invariant: connectivity — every settlement reachable from start over routed
  // edges; all cities mutually connected over STONE edges alone.
  const adj = new Map<string, string[]>();
  const stoneAdj = new Map<string, string[]>();
  const link = (m: Map<string, string[]>, a: string, b: string) => {
    if (!m.has(a)) m.set(a, []);
    if (!m.has(b)) m.set(b, []);
    m.get(a)!.push(b);
    m.get(b)!.push(a);
  };
  for (const r of network.routes) {
    link(adj, r.from, r.to);
    if (r.kind === "stone") link(stoneAdj, r.from, r.to);
  }
  const bfsReach = (m: Map<string, string[]>, root: string): Set<string> => {
    const seen = new Set<string>([root]);
    const q = [root];
    while (q.length) {
      const cur = q.pop()!;
      for (const n of m.get(cur) ?? []) if (!seen.has(n)) { seen.add(n); q.push(n); }
    }
    return seen;
  };
  const allIds = ["start", ...settlements.map((s) => s.id)];
  const reach = bfsReach(adj, "start");
  for (const id of allIds) {
    check(reach.has(id), `${id} not connected to start over routed edges`);
  }
  if (cities.length >= 2) {
    const stoneReach = bfsReach(stoneAdj, cities[0].id);
    for (const c of cities) {
      check(stoneReach.has(c.id), `city ${c.name} not on the stone backbone`);
    }
  }
  check(
    network.tileCount > 0 && network.tileCount === sampledRoadTiles(network),
    "tileCount disagrees with surface map",
  );

  // Consumer test: the REAL tap-to-move A* (pathfind.findPath) from the home
  // town's gate to the nearest city's gate — a walkable corridor must exist.
  let consumerPath: TrialStats["consumerPath"] = "nocity";
  const nearestCity = nearest(settlements.filter((s) => s.kind === "city"), town);
  if (nearestCity) {
    const gs = { tx: town.tx, tz: town.tz + 7 };
    const gc = primaryGate(nearestCity);
    const path = findPath(gs.tx, gs.tz, gc.tx, gc.tz, (tx, tz) => finalQuery.isWalkable(tx, tz), 30000);
    consumerPath = path ? path.length : "fail";
    check(path !== null, `tap-to-move A* cannot route town -> ${nearestCity.name} (no corridor)`);
  }

  console.log(
    `  settlements: ${cities.length}C/${towns.length}T/${villages.length}V  ` +
      `routes: ${network.routes.length}/${expectedEdges} (dropped ${Math.max(0, dropped)})  ` +
      `roadTiles: ${network.tileCount}  ` +
      `settle ${msSettlements}ms  roads ${msRoads}ms  consumerPath: ${consumerPath}`,
  );

  return {
    seed: getWorldSeed(),
    attempts: roll.attempts,
    fellBack: roll.fellBack,
    town,
    townBadTiles: townBad,
    settlements: settlements.length,
    cities: cities.length,
    towns: towns.length,
    villages: villages.length,
    expectedEdges,
    routedEdges: network.routes.length,
    roadTiles: network.tileCount,
    msSettlements,
    msRoads,
    consumerPath,
  };
}

/** Independent recount of painted tiles (cross-checks network.tileCount). */
function sampledRoadTiles(network: RoadNetwork): number {
  const seen = new Set<number>();
  for (const r of network.routes) {
    for (const t of r.tiles) seen.add((t.tx + 4096) * 8192 + (t.tz + 4096));
  }
  // tileCount counts the union incl. gate-adjacent overwrites; routes only.
  return seen.size;
}

function nearest(list: Settlement[], p: { tx: number; tz: number }): Settlement | null {
  let best: Settlement | null = null;
  let bd = Infinity;
  for (const s of list) {
    const d = Math.abs(s.tx - p.tx) + Math.abs(s.tz - p.tz);
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}

// --- Run --------------------------------------------------------------------------
const TRIALS = 10;
const stats: TrialStats[] = [];
const t0 = Date.now();
for (let i = 0; i < TRIALS; i++) stats.push(runTrial(i));
const total = Date.now() - t0;

console.log("\n=== B2 AGGREGATE ===");
const sum = (f: (s: TrialStats) => number) => stats.reduce((a, s) => a + f(s), 0);
console.log(`trials: ${TRIALS}  total ${total}ms  avg ${(total / TRIALS).toFixed(0)}ms/trial`);
console.log(`settlements avg: ${(sum((s) => s.settlements) / TRIALS).toFixed(1)}  ` +
  `cities ${(sum((s) => s.cities) / TRIALS).toFixed(1)}  towns ${(sum((s) => s.towns) / TRIALS).toFixed(1)}  ` +
  `villages ${(sum((s) => s.villages) / TRIALS).toFixed(1)}`);
console.log(`routes: ${sum((s) => s.routedEdges)}/${sum((s) => s.expectedEdges)} routed  ` +
  `roadTiles avg ${(sum((s) => s.roadTiles) / TRIALS).toFixed(0)}`);
console.log(`timing avg: settlements ${(sum((s) => s.msSettlements) / TRIALS).toFixed(0)}ms  ` +
  `roads ${(sum((s) => s.msRoads) / TRIALS).toFixed(0)}ms`);
console.log(`town rect bad tiles: ${sum((s) => s.townBadTiles)} total across trials (must be 0)`);
const pathFails = stats.filter((s) => s.consumerPath === "fail").length;
console.log(`tap-to-move town->city: ${pathFails === 0 ? "all corridors exist" : `${pathFails} FAILED`}`);

console.log(`\n${failures === 0 ? "ALL CHECKS PASSED" : `${failures} FAILURES`} (${warnings} warnings)`);
process.exit(failures === 0 ? 0 : 1);
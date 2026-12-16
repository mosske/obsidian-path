/**
 * B3b verification harness — imports the REAL engine modules (all pure,
 * Phaser-free) and runs the scene's full boot pipeline on fresh random seeds,
 * then asserts every B3 building invariant:
 *
 *   ensurePlayableWorldSeed -> pickTownTile -> generateSettlements
 *   -> generateSites + makeSettlementSite -> site-solidity env
 *   -> pre-road routing query -> buildRoadNetwork -> final query (roadAt)
 *
 * Invariants checked per site:
 *   1. every building footprint lies inside the site rect;
 *   2. no two objects share a tile (buildings vs everything, incl. signs and
 *      gateposts — footprints are visual mass, overlaps read as glitches);
 *   3. each building has exactly one door, on its perimeter ring, walkable,
 *      with a walkable tile just outside it;
 *   4. every door is reachable from the site's spawn anchor on walkable tiles;
 *   5. interiors are SEALED except through the door: with the door blocked,
 *      no interior tile is reachable from outside; with it open, every
 *      interior tile is reachable from the door;
 *   6. furniture / partitions / rugs stay inside the interior ring;
 *   7. the road network keeps every B2 edge (buildings never drop a route)
 *      and no road tile lands inside a building footprint;
 *   8. site derivation is deterministic (same seed -> identical sites).
 */
import { ensurePlayableWorldSeed, packTile } from "./src/engine/world/seedCheck";
import { createSolidityQuery, describeTile, type SolidityEnv } from "./src/engine/world/solidity";
import { generateSettlements, type Settlement } from "./src/engine/world/settlements";
import { buildRoadNetwork, type RoadNetwork } from "./src/engine/world/roads";
import {
  pickTownTile,
  generateSites,
  generateFarmPlans,
  makeSettlementSite,
  buildSiteSoliditySet,
  type Site,
  type SiteObject,
} from "./src/engine/world/sites";
import {
  buildingSolidTiles,
  buildingInteriorTiles,
  buildingAllTiles,
  doorTile,
  isWallTile,
  type BuildingSpec,
} from "./src/engine/world/buildings";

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
  if (!warnings || warnings < 12) {
    if (!cond) {
      warnings++;
      console.warn(`  warn: ${msg}`);
    }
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

/** BFS reachability over non-solid tiles, bounded to a box around the site. */
function bfsReach(
  start: { tx: number; tz: number },
  solid: (tx: number, tz: number) => boolean,
  bounds: { tx0: number; tz0: number; tx1: number; tz1: number },
): Set<string> {
  const seen = new Set<string>();
  if (solid(start.tx, start.tz)) return seen;
  const queue: { tx: number; tz: number }[] = [start];
  seen.add(`${start.tx},${start.tz}`);
  while (queue.length > 0) {
    const cur = queue.pop()!;
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = cur.tx + dx;
      const nz = cur.tz + dz;
      if (nx < bounds.tx0 || nx > bounds.tx1 || nz < bounds.tz0 || nz > bounds.tz1) continue;
      const key = `${nx},${nz}`;
      if (seen.has(key) || solid(nx, nz)) continue;
      seen.add(key);
      queue.push({ tx: nx, tz: nz });
    }
  }
  return seen;
}

/** The site's spawn anchor (mirrors SiteManager.siteGateAnchor). */
function siteAnchor(s: Site): { tx: number; tz: number } {
  const cx = Math.round((s.rect.tx0 + s.rect.tx1) / 2);
  return { tx: cx, tz: s.rect.tz1 - 1 };
}

interface BuildingReport {
  id: string;
  kind: BuildingKindLike;
  w: number;
  h: number;
  interiorOpen: number;
}
type BuildingKindLike = string;

interface TrialStats {
  seed: string;
  sites: number;
  buildings: number;
  routes: number;
  expectedEdges: number;
  roadTiles: number;
  interiorAvg: number;
}

function runTrial(i: number): TrialStats {
  const roll = ensurePlayableWorldSeed();
  check(!roll.fellBack, `seed roll fell back (attempts=${roll.attempts})`);
  const town = pickTownTile();
  const settlements = generateSettlements({ tx: town.tx, tz: town.tz });

  const farmPlans = generateFarmPlans(settlements, town);
  const sites = [
    ...generateSites(town, "Testhold", farmPlans.get("town")),
    ...settlements.map((s) => makeSettlementSite(s, farmPlans.get(s.id))),
  ];

  // 8. Determinism: same inputs -> byte-identical sites.
  const sites2 = [
    ...generateSites(town, "Testhold", farmPlans.get("town")),
    ...settlements.map((s) => makeSettlementSite(s, farmPlans.get(s.id))),
  ];
  check(JSON.stringify(sites) === JSON.stringify(sites2), "site derivation not deterministic");

  const siteEnv = makeSiteEnv(sites);
  const routingQuery = createSolidityQuery(siteEnv);
  const network: RoadNetwork = buildRoadNetwork(settlements, town, (tx, tz) =>
    routingQuery.isWalkable(tx, tz),
  );

  const stats: TrialStats = {
    seed: roll.seed,
    sites: sites.length,
    buildings: 0,
    routes: network.routes.length,
    expectedEdges: 0,
    roadTiles: 0,
    interiorAvg: 0,
  };
  let interiorSum = 0;
  let interiorCount = 0;

  for (const site of sites) {
    const solidSet = buildSiteSoliditySet([site]);
    const solidFn = (tx: number, tz: number): boolean => solidSet.has(`${tx},${tz}`);
    const anchor = siteAnchor(site);
    const bounds = {
      tx0: site.rect.tx0 - 10,
      tz0: site.rect.tz0 - 10,
      tx1: site.rect.tx1 + 10,
      tz1: site.rect.tz1 + 10,
    };

    // 6. Anchor walkable (the spawn/portal arrival point).
    check(!solidFn(anchor.tx, anchor.tz), `${site.id}: spawn anchor ${anchor.tx},${anchor.tz} is solid`);

    // 2. No object shares a tile with another object.
    const tileOwner = new Map<string, string>();
    for (const obj of site.objects) {
      const owner = (key: string): void => {
        const prev = tileOwner.get(key);
        check(prev === undefined, `${site.id}: object overlap at ${key} (${prev} vs ${obj.kind})`);
        tileOwner.set(key, obj.kind);
      };
      if (obj.b) {
        for (const key of buildingAllTiles(obj.b)) owner(key);
      } else if (obj.kind === "fence" || obj.kind === "house" || obj.kind === "well" || obj.kind === "inn" || obj.kind === "stable" || obj.kind === "orchard") {
        owner(`${obj.tx},${obj.tz}`);
      }
      // Non-solid clutter (signs, NPCs, gateposts, livestock) still must not
      // share a tile with anything — they are visible props.
      if (!obj.b && (obj.kind === "sign" || obj.kind === "vendor" || obj.kind === "questGiver" || obj.kind === "gatepost" || obj.kind === "livestock")) {
        owner(`${obj.tx},${obj.tz}`);
      }
    }

    // 1/3/4/5. Per-building checks.
    for (const obj of site.objects) {
      const b: BuildingSpec | undefined = obj.b;
      if (!b) continue;
      stats.buildings++;
      interiorCount++;
      const interior = buildingInteriorTiles(b);
      interiorSum += interior.size;

      // 1. Footprint inside the rect.
      for (const key of buildingAllTiles(b)) {
        const [txS, tzS] = key.split(",");
        const tx = Number(txS);
        const tz = Number(tzS);
        check(
          tx >= site.rect.tx0 && tx <= site.rect.tx1 && tz >= site.rect.tz0 && tz <= site.rect.tz1,
          `${site.id}/${b.id}: footprint tile ${key} outside site rect`,
        );
      }

      // 3. Door: exactly one, on the ring, walkable, walkable outside.
      const door = doorTile(b);
      check(isWallTile(b, door.tx, door.tz), `${site.id}/${b.id}: door not on perimeter ring`);
      check(!solidFn(door.tx, door.tz), `${site.id}/${b.id}: door tile is solid`);
      // Tile just outside the door.
      const ddx = door.tx === b.tx ? -1 : door.tx === b.tx + b.w - 1 ? 1 : 0;
      const ddz = door.tz === b.tz ? -1 : door.tz === b.tz + b.h - 1 ? 1 : 0;
      const outside = { tx: door.tx + ddx, tz: door.tz + ddz };
      check(
        !solidFn(outside.tx, outside.tz),
        `${site.id}/${b.id}: tile outside door (${outside.tx},${outside.tz}) is solid`,
      );
      const outsideDesc = describeTile(outside.tx, outside.tz);
      check(
        outsideDesc.water === "none" && outsideDesc.biome !== "mountain",
        `${site.id}/${b.id}: door faces water/mountain at ${outside.tx},${outside.tz}`,
      );

      // 4. Door reachable from the anchor.
      const reach = bfsReach(anchor, solidFn, bounds);
      check(reach.has(`${door.tx},${door.tz}`), `${site.id}/${b.id}: door ${door.tx},${door.tz} unreachable from anchor`);

      // 5a. Interior sealed with the door blocked.
      const sealedSolid = (tx: number, tz: number): boolean =>
        solidFn(tx, tz) || (tx === door.tx && tz === door.tz);
      const sealedReach = bfsReach(anchor, sealedSolid, bounds);
      let leaked = 0;
      for (const key of interior) {
        if (key === `${door.tx},${door.tz}`) continue;
        if (sealedReach.has(key)) leaked++;
      }
      check(leaked === 0, `${site.id}/${b.id}: ${leaked} interior tile(s) reachable with door blocked`);

      // 5b. Interior fully connected from the door.
      const innerReach = bfsReach(door, solidFn, bounds);
      let unreachable = 0;
      for (const key of interior) {
        if (!innerReach.has(key)) unreachable++;
      }
      check(unreachable === 0, `${site.id}/${b.id}: ${unreachable} interior tile(s) unreachable from door`);

      // 6. Furniture / partitions / rugs inside the interior ring.
      for (const f of b.interior.furniture) {
        check(
          f.tx >= 1 && f.tx + f.w - 1 <= b.w - 2 && f.tz >= 1 && f.tz + f.h - 1 <= b.h - 2,
          `${site.id}/${b.id}: furniture ${f.kind} at (${f.tx},${f.tz}) outside interior ring`,
        );
        // Solid furniture must actually be solid world-wide.
        if (f.solid) {
          for (let dz = 0; dz < f.h; dz++) {
            for (let dx = 0; dx < f.w; dx++) {
              const key = `${b.tx + f.tx + dx},${b.tz + f.tz + dz}`;
              check(solidSet.has(key), `${site.id}/${b.id}: solid furniture tile ${key} not in solidity set`);
            }
          }
        }
      }
      for (const p of b.interior.partitions) {
        check(p.from >= 1 && p.to <= b.w - 2 && p.cross >= 1 && p.cross <= b.h - 2, `${site.id}/${b.id}: partition out of interior ring`);
      }
      for (const rug of b.interior.rugs) {
        check(
          rug.tx >= 1 && rug.tx + rug.w - 1 <= b.w - 2 && rug.tz >= 1 && rug.tz + rug.h - 1 <= b.h - 2,
          `${site.id}/${b.id}: rug at (${rug.tx},${rug.tz}) outside interior ring`,
        );
      }
    }

    // 7. No road tile inside any footprint (routing avoided solids, so this
    //    catches any derivation drift between routing and rendering).
    const footprintKeys = new Set<string>();
    for (const obj of site.objects) {
      if (obj.b) for (const key of buildingAllTiles(obj.b)) footprintKeys.add(key);
    }
    for (const route of network.routes) {
      for (const t of route.tiles) {
        if (footprintKeys.has(`${t.tx},${t.tz}`)) {
          check(false, `${site.id}: road tile ${t.tx},${t.tz} (route ${route.from}->${route.to}) lands inside a building footprint`);
        }
      }
    }
  }

  // 7b. Road network keeps every B2 edge.
  const cities = settlements.filter((s) => s.kind === "city");
  const nonCityNodes = settlements.filter((s) => s.kind !== "city").length + 1;
  stats.expectedEdges = Math.max(0, cities.length - 1) + nonCityNodes + 1;
  check(network.routes.length >= stats.expectedEdges, `road edges ${network.routes.length} < expected ${stats.expectedEdges}`);
  for (const route of network.routes) {
    for (const t of route.tiles) stats.roadTiles++;
  }

  stats.interiorAvg = interiorCount > 0 ? Math.round((interiorSum / interiorCount) * 10) / 10 : 0;
  return stats;
}

const TRIALS = 25;
let totalBuildings = 0;
let totalRoutes = 0;
let totalExpected = 0;
let interiorSum = 0;
const t0 = Date.now();
for (let i = 0; i < TRIALS; i++) {
  const s = runTrial(i);
  totalBuildings += s.buildings;
  totalRoutes += s.routes;
  totalExpected += s.expectedEdges;
  interiorSum += s.interiorAvg;
}
const ms = Date.now() - t0;

console.log(`\n=== B3 summary (${TRIALS} trials, ${ms}ms) ===`);
console.log(`buildings: ${totalBuildings} (${(totalBuildings / TRIALS).toFixed(1)}/trial), interior avg open tiles: ${(interiorSum / TRIALS).toFixed(1)}`);
console.log(`routes: ${totalRoutes} vs expected ${totalExpected}`);
if (failures === 0) {
  console.log(`PASS — 0 failures, ${warnings} warnings`);
  process.exit(0);
} else {
  console.log(`FAIL — ${failures} failures, ${warnings} warnings`);
  process.exit(1);
}
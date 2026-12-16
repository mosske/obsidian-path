/**
 * Focused diagnostic for the B3b door failures: for every failing door, report
 * the outside tile, its owner, and the size of the connected component the
 * outside tile reaches (to distinguish "door faces a wall" from "door sealed
 * in a pocket"). Run on a few seeds; prints only failures.
 */
import { ensurePlayableWorldSeed } from "./src/engine/world/seedCheck";
import { generateSettlements } from "./src/engine/world/settlements";
import {
  pickTownTile,
  generateSites,
  generateFarmPlans,
  makeSettlementSite,
  buildSiteSoliditySet,
  type Site,
} from "./src/engine/world/sites";
import { buildingAllTiles, doorTile, type BuildingSpec } from "./src/engine/world/buildings";

function bfsSize(
  start: { tx: number; tz: number },
  solid: (tx: number, tz: number) => boolean,
  bounds: { tx0: number; tz0: number; tx1: number; tz1: number },
): Set<string> {
  const seen = new Set<string>();
  if (solid(start.tx, start.tz)) return seen;
  const q = [start];
  seen.add(`${start.tx},${start.tz}`);
  while (q.length) {
    const c = q.pop()!;
    for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]] as const) {
      const nx = c.tx + dx, nz = c.tz + dz, key = `${nx},${nz}`;
      if (nx < bounds.tx0 || nx > bounds.tx1 || nz < bounds.tz0 || nz > bounds.tz1) continue;
      if (seen.has(key) || solid(nx, nz)) continue;
      seen.add(key); q.push({ tx: nx, tz: nz });
    }
  }
  return seen;
}

function ownerAt(sites: Site[], tx: number, tz: number): string {
  for (const s of sites) {
    if (tx < s.rect.tx0 || tx > s.rect.tx1 || tz < s.rect.tz0 || tz > s.rect.tz1) continue;
    for (const o of s.objects) {
      if (o.b) {
        for (const k of buildingAllTiles(o.b)) {
          const [a, b] = k.split(",").map(Number);
          if (a === tx && b === tz) return `${o.kind}:${o.b.id}${k === `${o.b.tx + o.b.doorOffset},${o.b.tz}` ? "" : ""}`;
        }
      } else if (`${o.tx},${o.tz}` === `${tx},${tz}`) return o.kind;
    }
  }
  return "open";
}

const SEEDS = Number(process.argv[2] ?? 3);
for (let i = 0; i < SEEDS; i++) {
  const roll = ensurePlayableWorldSeed();
  const town = pickTownTile();
  const settlements = generateSettlements({ tx: town.tx, tz: town.tz });
  const farmPlans = generateFarmPlans(settlements, town);
  const sites = [
    ...generateSites(town, "Testhold", farmPlans.get("town")),
    ...settlements.map((s) => makeSettlementSite(s, farmPlans.get(s.id))),
  ];

  for (const site of sites) {
    const solidSet = buildSiteSoliditySet([site]);
    const solidFn = (tx: number, tz: number) => solidSet.has(`${tx},${tz}`);
    const cx = Math.round((site.rect.tx0 + site.rect.tx1) / 2);
    const anchor = { tx: cx, tz: site.rect.tz1 - 1 };
    const bounds = { tx0: site.rect.tx0 - 10, tz0: site.rect.tz0 - 10, tx1: site.rect.tx1 + 10, tz1: site.rect.tz1 + 10 };
    const anchorComp = bfsSize(anchor, solidFn, bounds);

    for (const o of site.objects) {
      const b: BuildingSpec | undefined = o.b;
      if (!b) continue;
      const door = doorTile(b);
      const ddx = door.tx === b.tx ? -1 : door.tx === b.tx + b.w - 1 ? 1 : 0;
      const ddz = door.tz === b.tz ? -1 : door.tz === b.tz + b.h - 1 ? 1 : 0;
      const outside = { tx: door.tx + ddx, tz: door.tz + ddz };
      const outsideSolid = solidFn(outside.tx, outside.tz);
      const outComp = bfsSize(outside, solidFn, bounds);
      const reachAnchor = outComp.has(`${anchor.tx},${anchor.tz}`);
      const doorReach = anchorComp.has(`${door.tx},${door.tz}`);
      if (!doorReach || outsideSolid || !reachAnchor) {
        console.log(
          `${site.id}/${b.id} [${b.kind} ${b.w}x${b.h}@${b.tx},${b.tz}] door=${door.tx},${door.tz} side=${b.doorSide} off=${b.doorOffset}`,
        );
        console.log(
          `   outside=${outside.tx},${outside.tz} solid=${outsideSolid} owner=${ownerAt(sites, outside.tx, outside.tz)} compSize=${outComp.size} reachAnchor=${reachAnchor} doorReach=${doorReach}`,
        );
      }
    }
  }
}
/** One-off diagnostic: WHY do road routes get dropped in B2?
 *  For every dropped route, answer:
 *   1. Is the goal gate reachable from the start gate at all (full BFS,
 *      no budget) over the pre-road walkability?
 *   2. If yes — how large a node budget does A* actually need?
 *   3. If no — is the blockage natural (deep water / mountains) or caused by
 *      the site-solidity set (fences/houses)?
 *  Runs seeds until a drop is found, then dumps details.
 */
import { ensurePlayableWorldSeed } from "./src/engine/world/seedCheck";
import { createSolidityQuery, type SolidityEnv } from "./src/engine/world/solidity";
import { generateSettlements, type Settlement } from "./src/engine/world/settlements";
import { buildRoadNetwork, routePath } from "./src/engine/world/roads";
import {
  pickTownTile,
  generateSites,
  generateFarmPlans,
  makeSettlementSite,
  buildSiteSoliditySet,
  type Site,
} from "./src/engine/world/sites";
import { nearestWalkableTile, type Tile } from "./src/engine/world/pathfind";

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

function pack(tx: number, tz: number): number {
  return (tx + 4096) * 8192 + (tz + 4096);
}

/** BFS reachability over a walkability fn (generous cap). */
function bfsReach(start: Tile, canWalk: (tx: number, tz: number) => boolean, cap = 400000): Set<number> {
  const seen = new Set<number>([pack(start.tx, start.tz)]);
  const q: Tile[] = [start];
  let head = 0;
  while (head < q.length && seen.size < cap) {
    const cur = q[head++];
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = cur.tx + dx;
      const nz = cur.tz + dz;
      const k = pack(nx, nz);
      if (seen.has(k) || !canWalk(nx, nz)) continue;
      seen.add(k);
      q.push({ tx: nx, tz: nz });
    }
  }
  return seen;
}

interface NodeRec {
  tx: number;
  tz: number;
  r: number;
  kind: "start" | Settlement["kind"];
}

function runTrial(i: number): boolean {
  const roll = ensurePlayableWorldSeed();
  const town = pickTownTile();
  const settlements = generateSettlements({ tx: town.tx, tz: town.tz });
  const farmPlans = generateFarmPlans(settlements, town);
  const sites = [
    ...generateSites(town, "Testhold", farmPlans.get("town")),
    ...settlements.map((s) => makeSettlementSite(s, farmPlans.get(s.id))),
  ];
  const env = makeSiteEnv(sites);
  const q = createSolidityQuery(env);
  const canWalk = (tx: number, tz: number) => q.isWalkable(tx, tz);
  const net = buildRoadNetwork(settlements, { tx: town.tx, tz: town.tz }, canWalk);

  // Expected edge set (mirrors buildRoadNetwork exactly).
  const nodes = new Map<string, NodeRec>();
  nodes.set("start", { tx: town.tx, tz: town.tz, r: 7, kind: "start" });
  for (const s of settlements) nodes.set(s.id, { tx: s.tx, tz: s.tz, r: s.radius, kind: s.kind });
  const dist = (a: NodeRec, b: NodeRec) => Math.hypot(a.tx - b.tx, a.tz - b.tz);
  const cityIds = settlements.filter((s) => s.kind === "city").map((s) => s.id);
  const expected: { from: string; to: string; kind: string }[] = [];
  if (cityIds.length >= 2) {
    const inTree = new Set<string>([cityIds[0]]);
    const remaining = new Set(cityIds.slice(1));
    while (remaining.size > 0) {
      let bA: string | null = null, bB: string | null = null, bD = Infinity;
      for (const a of inTree) for (const b of remaining) {
        const d = dist(nodes.get(a)!, nodes.get(b)!);
        if (d < bD) { bD = d; bA = a; bB = b; }
      }
      if (!bA || !bB) break;
      expected.push({ from: bA, to: bB, kind: "stone" });
      inTree.add(bB);
      remaining.delete(bB);
    }
  }
  const anchorIds = cityIds.length > 0 ? cityIds : [...nodes.keys()].filter((id) => id !== "start");
  for (const [id, n] of nodes) {
    if (n.kind === "city") continue;
    let best: string | null = null, bestD = Infinity;
    for (const aid of anchorIds) {
      if (aid === id) continue;
      const d = dist(n, nodes.get(aid)!);
      if (d < bestD) { bestD = d; best = aid; }
    }
    if (best !== null) expected.push({ from: id, to: best, kind: "dirt" });
  }
  expected.push({ from: "glade", to: "start", kind: "dirt" });

  const routed = new Set(net.routes.map((r) => `${r.from}->${r.to}`));
  const dropped = expected.filter((e) => !routed.has(`${e.from}->${e.to}`));
  if (dropped.length === 0) {
    console.log(`trial ${i}: seed=${roll.seed} OK (${net.routes.length}/${expected.length} routes)`);
    return false;
  }

  console.log(
    `\n=== trial ${i}: seed=${roll.seed} — ${dropped.length}/${expected.length} routes DROPPED ===` +
      `\n  home town=(${town.tx},${town.tz})  settlements: ` +
      settlements.map((s) => `${s.id}:${s.kind[0]}@(${s.tx},${s.tz})r${s.radius}`).join(" "),
  );
  const qNat = createSolidityQuery({});
  const canWalkNat = (tx: number, tz: number) => qNat.isWalkable(tx, tz);

  for (const e of dropped) {
    const na = nodes.get(e.from)!;
    const nb = nodes.get(e.to)!;
    // Raw gate tiles; buildRoadNetwork falls back to nearestWalkableTile(r=4).
    const rawA: Tile = { tx: na.tx, tz: na.tz + na.r };
    const rawB: Tile = { tx: nb.tx, tz: nb.tz + nb.r };
    const fa = canWalk(rawA.tx, rawA.tz) ? rawA : (nearestWalkableTile(rawA.tx, rawA.tz, 4, canWalk) ?? rawA);
    const fb = canWalk(rawB.tx, rawB.tz) ? rawB : (nearestWalkableTile(rawB.tx, rawB.tz, 4, canWalk) ?? rawB);
    const man = Math.abs(fa.tx - fb.tx) + Math.abs(fa.tz - fb.tz);

    const at30k = routePath(fa, fb, canWalk, 30000);
    const at300k = routePath(fa, fb, canWalk, 300000);
    const reachSite = bfsReach(fa, canWalk);
    const goalInSite = reachSite.has(pack(fb.tx, fb.tz));
    const reachNat = goalInSite ? new Set<number>() : bfsReach(fa, canWalkNat);
    const goalInNat = goalInSite ? true : reachNat.has(pack(fb.tx, fb.tz));

    console.log(
      `  drop ${e.from}->${e.to} [${e.kind}]  gates (${fa.tx},${fa.tz})->(${fb.tx},${fb.tz})  manhattan=${man}` +
        `  rawB=${rawB.tx},${rawB.tz} rawAok=${fa.tx === rawA.tx && fa.tz === rawA.tz} rawBok=${fb.tx === rawB.tx && fb.tz === rawB.tz}`,
    );
    console.log(
      `     30k:${at30k ? "PATH" : "null"}  300k:${at300k ? `PATH len=${at300k.length}` : "null"}` +
        `  BFS siteEnv:${goalInSite ? `reached (size ${reachSite.size})` : "UNREACHED"}` +
        `  BFS natural:${goalInNat ? "reached" : "UNREACHED"}`,
    );

    // --- Geometry dump around the destination gate -------------------------
    const destNode = nodes.get(e.to)!;
    console.log(
      `     dest ${e.to}: kind=${destNode.kind} center=(${destNode.tx},${destNode.tz}) r=${destNode.r}`,
    );
    // Site-solid tiles within 14 tiles of the gate.
    const solidSet = buildSiteSoliditySet(sites);
    const near: string[] = [];
    for (let dz = -14; dz <= 14; dz++) {
      for (let dx = -14; dx <= 14; dx++) {
        const x = fb.tx + dx;
        const z = fb.tz + dz;
        if (solidSet.has(`${x},${z}`)) near.push(`(${x},${z})`);
      }
    }
    console.log(`     site-solid within 14 of gate: ${near.length ? near.join(" ") : "(none)"}`);
    // Which site rects contain the gate or sit within 16 tiles?
    for (const s of sites) {
      const inX = fb.tx >= s.rect.tx0 - 16 && fb.tx <= s.rect.tx1 + 16;
      const inZ = fb.tz >= s.rect.tz0 - 16 && fb.tz <= s.rect.tz1 + 16;
      if (inX && inZ) {
        console.log(
          `     near site: ${s.id} (${s.kind}) rect ${s.rect.tx0},${s.rect.tz0}..${s.rect.tx1},${s.rect.tz1}`,
        );
      }
    }
    // Component of the dest gate itself: does it even reach its own center?
    if (!goalInSite) {
      const fromDest = bfsReach(fb, canWalk);
      const destCenterK = pack(destNode.tx, destNode.tz);
      console.log(
        `     dest-gate component (siteEnv): size=${fromDest.size}` +
          `  own center inside: ${fromDest.has(destCenterK)}`,
      );
    }
  }
  return true;
}

const TRIALS = 40;
let found = 0;
for (let i = 0; i < TRIALS && found < 3; i++) {
  if (runTrial(i)) found++;
}
if (found === 0) console.log("no route drops in 40 trials — rerun or widen.");
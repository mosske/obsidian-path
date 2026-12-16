/**
 * Settlements (Part B, §2i B2) — the world's second layer of structure.
 *
 * The B1 terrain gives the world coherent biomes; settlements give it a
 * reason to walk between them. Every world rolls 2–4 **cities** per
 * comfortable biome (plains / forest / desert / beach), plus a spread of
 * **towns** and **villages** — all placed deterministically from the active
 * world seed + the starting town's tile, so a save restores the exact same
 * settlements without carrying them in the payload.
 *
 * Placement rules (validated on the seed harness before engine wiring):
 *  - only tiles the glade BFS actually reached (settlements.ts reads the
 *    SAME reachable set the playability gate used — nowhere unreachable),
 *  - comfortable natural biomes only (mirrors the town picker),
 *  - site rects are visually clean: no water or mountains under them (props
 *    and Veil specks are fine — the site stamp paves them into built ground;
 *    per-tile reachability only matters for the CENTER, which the candidate
 *    pool already guarantees),
 *  - kept off the tutorial glade's doorstep and clear of the home town,
 *  - pairwise spacing: site rectangles never overlap (Chebyshev >= r1+r2+6),
 *  - seeded Fisher-Yates shuffle + greedy first-fit => same seed, same map.
 *
 * Pure + deterministic + Phaser-free.
 */

import { gladeReachableSet, unpackTileKey, COMFORTABLE } from "./seedCheck";
import { describeTile } from "./solidity";
import { getWorldSeed } from "./worldSeed";

/** The three settlement tiers (city = walled hub, town/village = open ground). */
export type SettlementKind = "city" | "town" | "village";

/**
 * What a settlement's gate leads to — the flavor the world hangs on each
 * entrance (Part B §2i B2, user design note): not every exit lines up with a
 * road. The south gate is always the road gate; the others are derived from
 * whatever the settlement borders — forest (hunting), water/shore (fishing),
 * or open plains (farms/orchards).
 */
export type GatePurpose = "road" | "forest" | "water" | "farm";

/** One entry/exit point of a settlement, on its site perimeter. */
export interface SettlementGate {
  /** Gate tile — a fence gap for walled cities, a gatepost spot otherwise. */
  tx: number;
  tz: number;
  purpose: GatePurpose;
}

export interface Settlement {
  /** Stable id (also the Site id) — deterministic per world seed. */
  id: string;
  kind: SettlementKind;
  /** Curated display name (the name sign reads this). */
  name: string;
  /** Center tile of the settlement's site rectangle. */
  tx: number;
  tz: number;
  /** Half-extent of the site rectangle in tiles (inclusive -> (2r+1)²). */
  radius: number;
  /** The natural biome the site sits on (flavor; the ground is forced "town"). */
  biome: string;
  /** Entry/exit points: the south road gate first, then feature gates
   *  (forest/water/farm) derived from the tiles the settlement borders. */
  gates: SettlementGate[];
}

/** Site half-extents by tier: cities are walled and big, villages are huts. */
export const SETTLEMENT_RADIUS: Record<SettlementKind, number> = {
  city: 8,
  town: 6,
  village: 4,
};

/** Placement budgets (per-world caps so object counts stay phone-cheap). */
const MAX_CITIES = 8;
const MAX_TOWNS = 5;
const MAX_VILLAGES = 5;
/** Chebyshev distance the glade keeps for itself (glade is ±9 + margin). */
const MIN_FROM_ORIGIN = 20;
/** Chebyshev distance the home town keeps for itself. */
const MIN_FROM_START = 16;
/** Extra margin between two settlement rectangles (tiles). */
const SPACING_MARGIN = 6;

/** Cities are seeded per biome in this order (deterministic). */
const CITY_BIOME_ORDER = ["plains", "forest", "desert", "beach"] as const;

// Curated name pools (disjoint from the starting town's TOWN_NAMES pool, so
// the home town always reads distinct from the generated settlements).
const CITY_NAMES = [
  "Karak Hold",
  "Steelhaven",
  "Blackwater",
  "Silverion",
  "Grimward",
  "Caer Dhuin",
  "Tharnstead",
  "Veilwatch",
  "Dun Morath",
  "Emberkeep",
  "Frostguard",
  "Storm's End",
];
const TOWN_NAMES = [
  "Hollowbrook",
  "Redfield",
  "Mudwater",
  "Oakhollow",
  "Pinecrest",
  "Fenwick",
  "Aldermoor",
  "Briar Glen",
  "Stonebridge",
  "Amberdale",
  "Wolfhollow",
  "Ravenswick",
];
const VILLAGE_NAMES = [
  "Thorn's End",
  "Mill's Rest",
  "Rookery",
  "Foxhollow",
  "Wickham",
  "Brambletye",
  "Nettleford",
  "Sheepcote",
  "Hearth",
  "Lowood",
  "Gristhorpe",
  "Puddlewick",
];

/** FNV-1a string hash -> uint32 (deterministic across runs). Exported so the
 *  settlement-fabric planner (sites.ts) can derive per-settlement RNGs from
 *  the same ids without drifting from placement's stream. */
export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** mulberry32 — small, fast, well-distributed seeded PRNG. Exported for the
 *  settlement-fabric planner (same reason as hashString). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A placement candidate: a reachable, comfortable, natural tile. */
interface Cand {
  tx: number;
  tz: number;
  biome: string;
}

/**
 * The settlement's south gate — the road gate. Roads and respawns anchor to
 * the primary gate's approach; the other gates are feature exits (no roads).
 */
export function primaryGate(s: Settlement): SettlementGate {
  return s.gates[0];
}

/**
 * Derive a settlement's feature gates from the world it sits on (Part B §2i
 * B2, user design note: "not all entry/exit points line up with roads").
 *
 * Scans a ray of tiles (r+1..r+4) along each non-south cardinal direction
 * and tallies what the settlement borders:
 *  - water or beach tiles  -> a **water** gate (fishing: a dock goes outside),
 *  - forest tiles          -> a **forest** gate (hunting grounds beyond),
 *  - open plains           -> a **farm** gate (fields/orchards outside).
 * The strongest directions win (water > forest > farm), up to `maxExtra`
 * gates; the south edge is reserved for the road gate. Deterministic: pure
 * describeTile sampling, no randomness.
 */
export function deriveFeatureGates(
  cx: number,
  cz: number,
  r: number,
  maxExtra: number,
): SettlementGate[] {
  if (maxExtra <= 0) return [];
  const RAY = 4; // tiles sampled beyond the perimeter (r+1 .. r+4)
  const dirs: { name: "n" | "e" | "w"; dx: number; dz: number }[] = [
    { name: "n", dx: 0, dz: -1 },
    { name: "e", dx: 1, dz: 0 },
    { name: "w", dx: -1, dz: 0 },
  ];

  interface DirScore {
    dir: (typeof dirs)[number];
    purpose: GatePurpose | null;
    score: number;
  }
  const scored: DirScore[] = [];

  for (const dir of dirs) {
    let water = 0;
    let forest = 0;
    let plains = 0;
    for (let d = 1; d <= RAY; d++) {
      const desc = describeTile(cx + dir.dx * (r + d), cz + dir.dz * (r + d));
      // Beach counts as water access — it IS the fishing shore.
      if (desc.water !== "none" || desc.biome === "beach") water++;
      if (desc.biome === "forest") forest++;
      if (desc.biome === "plains") plains++;
    }
    // Best purpose for this direction (highest signal wins ties by priority).
    let purpose: GatePurpose | null = null;
    let score = 0;
    if (water >= 2 && water * 3 > score) {
      purpose = "water";
      score = water * 3;
    }
    if (forest >= 2 && forest * 2 > score) {
      purpose = "forest";
      score = forest * 2;
    }
    if (plains >= 3 && plains * 1 > score) {
      purpose = "farm";
      score = plains * 1;
    }
    scored.push({ dir, purpose, score });
  }

  // Strongest first; direction order (n, e, w) breaks ties deterministically.
  scored.sort((a, b) => b.score - a.score);

  const out: SettlementGate[] = [];
  for (const s of scored) {
    if (out.length >= maxExtra) break;
    if (!s.purpose) continue;
    out.push({
      tx: cx + s.dir.dx * r,
      tz: cz + s.dir.dz * r,
      purpose: s.purpose,
    });
  }
  // Perimeter order (n, e, w) for stable rendering/serialization.
  const order: Record<string, number> = { n: 0, e: 1, w: 2 };
  out.sort((a, b) => {
    const da = a.tz < cz ? "n" : a.tx > cx ? "e" : "w";
    const db = b.tz < cz ? "n" : b.tx > cx ? "e" : "w";
    return order[da] - order[db];
  });
  return out;
}

/** Secondary-gate budget per tier (cities are big: up to 3 entrances total). */
export const FEATURE_GATE_BUDGET: Record<SettlementKind, number> = {
  city: 2,
  town: 2,
  village: 1,
};

/**
 * Assemble a settlement's full gate list: the south road gate first (roads +
 * respawns anchor there), then up to `FEATURE_GATE_BUDGET[kind]` feature gates.
 */
export function buildGates(
  cx: number,
  cz: number,
  r: number,
  kind: SettlementKind,
): SettlementGate[] {
  return [
    { tx: cx, tz: cz + r, purpose: "road" as GatePurpose },
    ...deriveFeatureGates(cx, cz, r, FEATURE_GATE_BUDGET[kind]),
  ];
}

/**
 * Generate this world's settlements: 2–4 cities per comfortable biome (up to
 * a global cap), plus towns and villages, all on glade-reachable land and
 * spaced so their site rectangles never overlap. Deterministic: the same
 * world seed + starting town always yields the same list (ids included), so
 * saves never need to carry settlements — they re-derive from the seed.
 *
 * `startTown` is the home town's center tile; the starting town itself is
 * NOT re-placed here (townState owns it) — it only anchors spacing.
 */
export function generateSettlements(startTown: { tx: number; tz: number }): Settlement[] {
  const rng = mulberry32(hashString(`${getWorldSeed()}|${startTown.tx},${startTown.tz}`));
  const reached = gladeReachableSet();
  if (reached.size === 0) return [];

  // --- Candidate pool: comfortable natural land the BFS actually reached -----
  const pool: Cand[] = [];
  for (const k of reached) {
    const { tx, tz } = unpackTileKey(k);
    if (Math.max(Math.abs(tx), Math.abs(tz)) < MIN_FROM_ORIGIN) continue;
    if (
      Math.max(Math.abs(tx - startTown.tx), Math.abs(tz - startTown.tz)) < MIN_FROM_START
    ) {
      continue;
    }
    const d = describeTile(tx, tz);
    if (d.solid || !COMFORTABLE.has(d.biome)) continue;
    pool.push({ tx, tz, biome: d.biome });
  }
  if (pool.length === 0) return [];

  // Deterministic Fisher-Yates shuffle over the whole pool.
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }

  // --- Greedy placement -------------------------------------------------------
  const placed: Settlement[] = [];
  /** Claimed tiles + radii: the home town anchors the first entry. */
  const blockers: { tx: number; tz: number; r: number }[] = [
    { tx: startTown.tx, tz: startTown.tz, r: 7 },
  ];

  const fits = (c: Cand, r: number): boolean => {
    for (const b of blockers) {
      const dist = Math.max(Math.abs(c.tx - b.tx), Math.abs(c.tz - b.tz));
      if (dist < r + b.r + SPACING_MARGIN) return false;
    }
    return true;
  };

  // Rect-validation memo: neighboring candidate rects share most tiles, so a
  // memoized describeTile turns the (2r+1)² scan into a few fresh samples.
  const rectMemo = new Map<number, boolean>();
  const tileClean = (tx: number, tz: number): boolean => {
    const k = (tx + 32768) * 65536 + (tz + 32768);
    let ok = rectMemo.get(k);
    if (ok === undefined) {
      const d = describeTile(tx, tz);
      // The rect standard is VISUAL: ground the site stamp would erase in a
      // broken way — any water (a river/shoreline ending abruptly at a wall)
      // and mountains (a city cannot be stamped onto a peak). Everything else
      // is pave-able: natural props and Veil specks are overwritten into
      // built ground, and per-tile reachability doesn't matter inside the
      // rect (the stamped ground is walkable and the CENTER's reachability —
      // guaranteed by the candidate pool — anchors the whole settlement to
      // the glade BFS). Requiring clean Veil/props/reach per tile would make
      // 17x17 city rects statistically impossible (Veil alone covers ~4.5%
      // of the world in uniform specks).
      ok = d.water === "none" && d.biome !== "mountain";
      rectMemo.set(k, ok);
    }
    return ok;
  };

  /**
   * The whole site rectangle must sit on dry, natural ground — a city centered
   * near the coast would otherwise jut half onto the ocean. Early-outs on the
   * first dirty tile, so coastal rejections die within a few samples.
   */
  const rectOk = (c: Cand, r: number): boolean => {
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        if (!tileClean(c.tx + dx, c.tz + dz)) return false;
      }
    }
    return true;
  };

  const claim = (c: Cand, kind: SettlementKind, r: number): Settlement => {
    blockers.push({ tx: c.tx, tz: c.tz, r });
    return {
      id: `st-${placed.length}`,
      kind,
      name: "", // filled by the caller-side name picker below
      tx: c.tx,
      tz: c.tz,
      radius: r,
      biome: c.biome,
      // Gates are pure world queries (describeTile rays) — deterministic per
      // placement, so saves never need to carry them.
      gates: buildGates(c.tx, c.tz, r, kind),
    };
  };

  /** Draw a name from `names`, skipping any already used (defensive). */
  const usedNames = new Set<string>();
  const pickName = (names: string[]): string => {
    for (let i = 0; i < names.length; i++) {
      const n = names[Math.floor(rng() * names.length)];
      if (!usedNames.has(n)) {
        usedNames.add(n);
        return n;
      }
    }
    // Exhausted (never with the shipped pools): suffix it.
    const base = names[0];
    let k = 2;
    while (usedNames.has(`${base} ${k}`)) k++;
    usedNames.add(`${base} ${k}`);
    return `${base} ${k}`;
  };

  // Cities: 2-4 per comfortable biome, biome order fixed, global cap.
  let cityBudget = MAX_CITIES;
  for (const biomeKey of CITY_BIOME_ORDER) {
    if (cityBudget <= 0) break;
    const want = 2 + Math.floor(rng() * 3); // 2..4
    let got = 0;
    for (const c of pool) {
      if (got >= want || cityBudget <= 0) break;
      if (c.biome !== biomeKey) continue;
      if (!fits(c, SETTLEMENT_RADIUS.city)) continue;
      if (!rectOk(c, SETTLEMENT_RADIUS.city)) continue;
      const s = claim(c, "city", SETTLEMENT_RADIUS.city);
      s.name = pickName(CITY_NAMES);
      placed.push(s);
      got++;
      cityBudget--;
    }
  }

  // Towns then villages: any comfortable biome, same spacing rules.
  for (const [kind, budget] of [
    ["town", MAX_TOWNS],
    ["village", MAX_VILLAGES],
  ] as const) {
    let got = 0;
    for (const c of pool) {
      if (got >= budget) break;
      if (!fits(c, SETTLEMENT_RADIUS[kind])) continue;
      if (!rectOk(c, SETTLEMENT_RADIUS[kind])) continue;
      const s = claim(c, kind, SETTLEMENT_RADIUS[kind]);
      s.name = pickName(kind === "town" ? TOWN_NAMES : VILLAGE_NAMES);
      placed.push(s);
      got++;
    }
  }

  return placed;
}
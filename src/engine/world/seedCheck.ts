/**
 * Seed playability (Part B, §2i B1) — the guardrail that keeps the fresh
 * random world seed fun: a seed is only playable if the hero, standing in the
 * tutorial glade, can actually walk out into a connected world.
 *
 * The check is a BFS over the natural solidity grid — the exact module A*,
 * blocked steps, and the minimap read, so deep water, mountains without
 * passes, and blocking props all count as walls — starting from the ring of
 * natural tiles just outside the 19x19 glade. A seed passes when:
 *
 *  - the reachable set is big (the glade sits on a real continent, not a
 *    sandbar or an ocean shelf), AND
 *  - the town ring (Chebyshev 24..64 tiles out — where settlements go) holds
 *    enough comfortable buildable land for placement (B2's cities + towns).
 *
 * Pure + deterministic + Phaser-free. `ensurePlayableWorldSeed` runs the
 * resample loop and leaves the winning seed active; if no random seed passes
 * it falls back to the known-good default world so New Game is never bricked.
 */

import { describeTile, type TileDescription } from "./solidity";
import { setWorldSeed, getWorldSeed, newWorldSeed, DEFAULT_WORLD_SEED } from "./worldSeed";

/** Chebyshev ring (tiles from the glade) where settlements may be placed.
 * Exported: sites.ts pickTownTile scans the same ring deterministically. */
export const TOWN_RING_MIN = 24;
export const TOWN_RING_MAX = 64;

/** Biomes that read as buildable land (mirrors sites.ts TOWN_LAND_BIOMES).
 * Exported for settlement placement (B2), which draws from the same pool. */
export const COMFORTABLE = new Set(["plains", "forest", "beach", "desert"]);

/**
 * Playability bars (calibrated on the B1 tuning harness: a healthy seed
 * reaches tens of thousands of tiles and thousands of ring candidates, so
 * these only reject genuinely broken worlds — ocean glades, sandbars, and
 * glades walled into pockets).
 */
const MIN_REACHED = 6000;
const MIN_CANDIDATES = 30;
/** BFS expansion cap — a disk of radius ~120 tiles, far past the town ring. */
const MAX_EXPANSIONS = 45000;

export interface SeedPlayability {
  seed: string;
  playable: boolean;
  /** Tiles reachable from the glade edge on foot. */
  reached: number;
  /** Comfortable-land tiles in the town ring whose whole 15x15 site rect is
   *  clean ground (the standard pickTownTile / settlement placement hold to). */
  candidates: number;
}

/** Tile packing for the BFS visit set (collision-free within ±4096 tiles).
 * Exported for placement code (sites.ts) that queries the reachable set. */
export function packTile(tx: number, tz: number): number {
  return (tx + 4096) * 8192 + (tz + 4096);
}

/** Inverse of packTile — decode a BFS visit-set key back to tile indices. */
export function unpackTileKey(k: number): { tx: number; tz: number } {
  return { tx: Math.floor(k / 8192) - 4096, tz: (k % 8192) - 4096 };
}

/** One seed's BFS result: the reachable set + its memoized describer. */
interface SeedBfsEntry {
  /** Packed tile keys reachable from the glade edge on foot. */
  seen: Set<number>;
  /** Memoized natural-world describer (BFS probes + ring survey share it). */
  describe: (tx: number, tz: number) => TileDescription;
}

/** Per-seed BFS cache (New Game rolls a seed, then settlements reuse it). */
const bfsCache = new Map<string, SeedBfsEntry>();
/** Keep only the last few worlds' sets — a session never needs more. */
const BFS_CACHE_LIMIT = 4;

/**
 * Build (and cache) the glade BFS for the ACTIVE world seed. The BFS seeds a
 * ring of natural tiles just outside the 19x19 glade and floods walkable
 * ground only (the world's own solidity — deep water, mountains without
 * passes, and blocking props all count as walls).
 */
function getOrBuildBfs(): SeedBfsEntry {
  const seed = getWorldSeed();
  const cached = bfsCache.get(seed);
  if (cached) return cached;

  // Memoized descriptions: the BFS neighbor probes and the ring survey both
  // ask about the same tiles, and describeTile is the expensive part.
  const descCache = new Map<number, TileDescription>();
  const describe = (tx: number, tz: number): TileDescription => {
    const k = packTile(tx, tz);
    let d = descCache.get(k);
    if (d === undefined) {
      d = describeTile(tx, tz);
      descCache.set(k, d);
    }
    return d;
  };

  // Seed the BFS with the ring of natural tiles just outside the glade
  // (the glade itself is ±9 of forced plains; ±10 is the first real ground).
  const R = 9;
  const seen = new Set<number>();
  const queue: number[] = [];
  const push = (tx: number, tz: number): void => {
    const k = packTile(tx, tz);
    if (seen.has(k)) return;
    seen.add(k);
    queue.push(k);
  };
  for (let d = -R - 1; d <= R + 1; d++) {
    push(d, -R - 1);
    push(d, R + 1);
    push(-R - 1, d);
    push(R + 1, d);
  }

  // BFS outward through walkable ground only (the world's own solidity).
  let head = 0;
  let expanded = 0;
  while (head < queue.length && expanded < MAX_EXPANSIONS) {
    const k = queue[head++];
    expanded++;
    const tx = Math.floor(k / 8192) - 4096;
    const tz = (k % 8192) - 4096;
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = tx + dx;
      const nz = tz + dz;
      const nk = packTile(nx, nz);
      if (seen.has(nk)) continue;
      if (describe(nx, nz).solid) continue;
      seen.add(nk);
      queue.push(nk);
    }
  }

  const entry: SeedBfsEntry = { seen, describe };
  bfsCache.set(seed, entry);
  // Evict the oldest entry beyond the cap (Map iterates in insertion order).
  while (bfsCache.size > BFS_CACHE_LIMIT) {
    const oldest = bfsCache.keys().next().value;
    if (oldest === undefined) break;
    bfsCache.delete(oldest);
  }
  return entry;
}

/**
 * The tiles reachable from the tutorial glade on foot under the ACTIVE world
 * seed (cached per seed — the playability check warms it, settlement
 * placement (B2) reads it). Packed keys; decode with unpackTileKey.
 */
export function gladeReachableSet(): Set<number> {
  return getOrBuildBfs().seen;
}

/**
 * Check whether `seed` produces a playable world. Side effect: leaves the
 * world re-keyed to `seed` (the resample loop wants exactly that).
 */
export function checkWorldPlayability(seed: string): SeedPlayability {
  setWorldSeed(seed);
  const { seen, describe } = getOrBuildBfs();

  // Town-ring survey: comfortable buildable land the BFS actually reached
  // AND whose whole 15x15 site rect is clean ground (no water / mountain —
  // the visual standard the home town AND every generated settlement hold
  // to, B2). Counting plain comfortable tiles let through worlds whose ring
  // was all coastline: thousands of "buildable" centers, not one of them
  // wide enough to host a town rect — and New Game would stamp the town
  // inside the tutorial glade on the unvalidated fallback tile. The rect
  // scan early-outs on the first dirty tile and shares the BFS's describe
  // memo, so the survey stays in the same tens-of-milliseconds class.
  const R = 7; // makeTownSite / pickTownTile's half-extent.
  const rectClean = (cx: number, cz: number): boolean => {
    for (let dz = -R; dz <= R; dz++) {
      for (let dx = -R; dx <= R; dx++) {
        const d = describe(cx + dx, cz + dz);
        if (d.water !== "none" || d.biome === "mountain") return false;
      }
    }
    return true;
  };
  let candidates = 0;
  for (const k of seen) {
    const { tx, tz } = unpackTileKey(k);
    const dist = Math.max(Math.abs(tx), Math.abs(tz));
    if (dist < TOWN_RING_MIN || dist > TOWN_RING_MAX) continue;
    if (!COMFORTABLE.has(describe(tx, tz).biome)) continue;
    if (rectClean(tx, tz)) candidates++;
  }

  return {
    seed,
    reached: seen.size,
    candidates,
    playable: seen.size >= MIN_REACHED && candidates >= MIN_CANDIDATES,
  };
}

/** The outcome of a New Game seed roll (attempts + fallback for diagnostics). */
export interface WorldSeedResult {
  /** The seed left active in the registry. */
  seed: string;
  /** How many random seeds were tried before settling. */
  attempts: number;
  /** True when no random seed passed and the default world was restored. */
  fellBack: boolean;
}

/** A seed's rough quality score (bigger reachable world + more ring land). */
function seedScore(r: SeedPlayability): number {
  return r.reached + r.candidates * 10;
}

/**
 * Roll fresh random seeds until one is playable, leaving the winner active
 * in the world-seed registry. `maxAttempts` bounds the boot cost (each check
 * is a capped BFS — tens of milliseconds on a phone); if nothing passes, the
 * known-good default world is restored so New Game can never be bricked.
 */
export function ensurePlayableWorldSeed(maxAttempts = 24): WorldSeedResult {
  let best: SeedPlayability | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const result = checkWorldPlayability(newWorldSeed());
    if (result.playable) {
      // checkWorldPlayability already left this seed active; re-set for the
      // invariant "the registry holds a playable seed on return".
      setWorldSeed(result.seed);
      return { seed: result.seed, attempts: attempt, fellBack: false };
    }
    if (best === null || seedScore(result) > seedScore(best)) best = result;
  }
  setWorldSeed(DEFAULT_WORLD_SEED);
  return { seed: DEFAULT_WORLD_SEED, attempts: maxAttempts, fellBack: true };
}
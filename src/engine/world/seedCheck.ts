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
import { setWorldSeed, newWorldSeed, DEFAULT_WORLD_SEED } from "./worldSeed";

/** Chebyshev ring (tiles from the glade) where settlements may be placed. */
const TOWN_RING_MIN = 24;
const TOWN_RING_MAX = 64;

/** Biomes that read as buildable land (mirrors sites.ts TOWN_LAND_BIOMES). */
const COMFORTABLE = new Set(["plains", "forest", "beach", "desert"]);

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
  /** Comfortable-land tiles in the town ring that the BFS reached. */
  candidates: number;
}

/** Tile packing for the BFS visit set (collision-free within ±4096 tiles). */
function packTile(tx: number, tz: number): number {
  return (tx + 4096) * 8192 + (tz + 4096);
}

/**
 * Check whether `seed` produces a playable world. Side effect: leaves the
 * world re-keyed to `seed` (the resample loop wants exactly that).
 */
export function checkWorldPlayability(seed: string): SeedPlayability {
  setWorldSeed(seed);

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

  // Town-ring survey: comfortable buildable land the BFS actually reached.
  let candidates = 0;
  for (const k of seen) {
    const tx = Math.floor(k / 8192) - 4096;
    const tz = (k % 8192) - 4096;
    const dist = Math.max(Math.abs(tx), Math.abs(tz));
    if (dist < TOWN_RING_MIN || dist > TOWN_RING_MAX) continue;
    if (COMFORTABLE.has(describe(tx, tz).biome)) candidates++;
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
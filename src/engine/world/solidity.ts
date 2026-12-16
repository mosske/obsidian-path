/**
 * World solidity — the collision truth of the open world (Milestone 6, §2h).
 *
 * Pure + deterministic + Phaser-free: every answer is a function of the tile
 * coordinates and the shared seeded noise fields, so a tile that is a deep
 * river is deep in every system that asks (A* routing, blocked steps, enemy
 * movement, light occlusion, the minimap) and across sessions (saves restore
 * the same world). The terrain renderer reads the same module for its depth
 * shading, so what you SEE is exactly what blocks you.
 *
 * The rules (player direction, §2h M6):
 *  - **Deep water / oceans** are impassable; beaches stay open.
 *  - **Rivers** are carved by the river-channel noise: a depth gradient from
 *    wadeable shallow banks to an impassable deep bed, with rare **fords**
 *    (ford-field highs) where the deep bed can be crossed on foot.
 *  - **Mountains** are impassable except through **passes** (pass-field highs).
 *  - **Props** that read as obstacles (trees, cacti, boulders) block movement;
 *    soft scatter (reeds, sparkles, pebbles, waves) never does. The prop roll
 *    mirrors the terrain renderer's hash exactly, so there are no invisible
 *    walls and no walk-through trees.
 *  - **Site structures** (fence rings, house walls, wells) block movement via
 *    the pure site-solidity map; site ground itself is never natural-solid
 *    (built ground — a town sitting on a riverbank keeps its river outside
 *    the fence, exactly like the renderer's biome override).
 *
 * Determinism note: `hash2`/`rand2` below MUST stay bit-identical to the
 * copies in systems/terrain.ts — they decide which tiles carry props, and a
 * mismatch would mean invisible blockers or walk-through trees.
 */

import { TILE } from "./grid";
import { getBiome } from "../systems/biomes";
import {
  sampleHeight,
  sampleMoisture,
  sampleTemperature,
  sampleCorruption,
  sampleRiverChannel,
  sampleFord,
  sampleMountainPass,
} from "../systems/noise";

/** River depth thresholds on the |channel| field (calibrated on the seeded fields). */
const RIVER_DEEP = 0.013; // |channel| below this = deep bed (impassable unless a ford)
const RIVER_SHALLOW = 0.034; // below this = wadeable bank
/** Ford field high enough to make a deep riverbed crossable. */
const FORD_THRESHOLD = 0.42;
/**
 * Pass field high enough to carve a walkable corridor through mountains.
 * Part B (§2i B1): raised 0.37 -> 0.48 alongside the Candidate-B frequencies —
 * continental mountain ranges need rarer, more meaningful passes (validated:
 * 8/8 town placements + 200/200 glade-reachability under the B1 harness).
 */
const PASS_THRESHOLD = 0.48;
/** Veil corruption threshold — mirrored from biomes.ts (Veil ground is flat and open). */
const VEIL_THRESHOLD = 0.52;
/** Props that block movement (soft scatter never does). Exported so the
 * terrain renderer can gate its blocking-prop painting on the exact same set. */
export const SOLID_PROPS = new Set(["tree", "cactus", "rock"]);

/** Deterministic 2D integer hash -> [0, 1). MUST mirror systems/terrain.ts. */
function hash2(ix: number, iz: number): number {
  let n = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263)) | 0;
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177) | 0;
  n = (n ^ (n >>> 16)) >>> 0;
  return n / 4294967296;
}

/** The k-th stable random value in [0,1) for tile (ix, iz), salted by k. */
function rand2(ix: number, iz: number, k: number): number {
  return hash2(ix + k * 1013, iz - k * 613);
}

/** Where a tile's water sits in its depth gradient (rivers + oceans alike). */
export type WaterKind = "none" | "shallow" | "deep" | "ford";

/**
 * Road surface on a tile (Part B, §2i B2): wide stone mains between cities,
 * narrower dirt branches to towns/villages. Roads never change walkability
 * (they sit on ground that was already walkable) — they clear the tile's
 * props and repaint the surface in renderer + minimap.
 */
export type RoadKind = "stone" | "dirt";

/**
 * Road surface palette (Part B §2i B2) — single source of truth shared by the
 * terrain renderer and the minimap, so the world and the corner map can never
 * disagree about what a stone main or a dirt branch looks like (same pattern
 * as the shared water depth rings in biomes.ts).
 */
export const ROAD_STONE_COLOR = "#8f887a";
export const ROAD_DIRT_COLOR = "#9a7452";

/** The full solidity/terrain answer for one tile — the single source of truth. */
export interface TileDescription {
  /** Effective biome key (site override wins over the noise biome). */
  biome: string;
  /** Water state of the tile (river bed/banks or ocean/lake water). */
  water: WaterKind;
  /** 0 = dry land; otherwise a 0..1 depth (deeper = darker on the map/terrain). */
  depth: number;
  /** True on a mountain pass — a walkable corridor through impassable peaks. */
  pass: boolean;
  /** Road surface on the tile, or null (roads: Part B §2i B2). */
  road: RoadKind | null;
  /** True when the tile carries a movement-blocking prop (tree/cactus/boulder). */
  propSolid: boolean;
  /** True when a site structure (fence/house/well) occupies the tile. */
  structureSolid: boolean;
  /** The final movement answer: true = impassable. */
  solid: boolean;
}

/**
 * Environment hooks injected by the scene (all optional — a bare call
 * describes pure wilderness). `siteBiome` returns the forced ground biome of
 * whichever site contains the tile (null = wilderness); `siteSolid` reports
 * whether a site structure (fence/house/well) stands on the tile; `roadAt`
 * returns the road surface on the tile (B2 — wired once the road network is
 * built, and deliberately absent while roads are being routed).
 */
export interface SolidityEnv {
  siteBiome?: (tx: number, tz: number) => string | null;
  siteSolid?: (tx: number, tz: number) => boolean;
  roadAt?: (tx: number, tz: number) => RoadKind | null;
}

/**
 * Describe tile (tx, tz): biome, water depth, pass/prop/structure flags, and
 * the final solidity. Pure — safe to call from any system, any number of
 * times (the query wrapper below adds caching for the hot paths).
 */
export function describeTile(tx: number, tz: number, env: SolidityEnv = {}): TileDescription {
  const siteBiome = env.siteBiome?.(tx, tz) ?? null;
  const structureSolid = env.siteSolid?.(tx, tz) ?? false;
  const road = env.roadAt?.(tx, tz) ?? null;

  // Built ground (sites): never natural-solid (no rivers/mountains/oceans
  // carve through a town or glade), but the site's biome still scatters its
  // natural props exactly like the renderer — the glade's plains keep their
  // sparse trees, the town's paved ground stays clear. Structures (fences,
  // houses, wells) block on top of that. Roads clear props (a road never
  // runs through a tree) but never change the structure answer.
  if (siteBiome !== null) {
    const biome = getBiome(siteBiome);
    const propSolid =
      road === null &&
      biome !== undefined &&
      biome.prop !== "none" &&
      SOLID_PROPS.has(biome.prop) &&
      rand2(tx, tz, 999) < biome.propDensity;
    return {
      biome: siteBiome,
      water: "none",
      depth: 0,
      pass: false,
      road,
      propSolid,
      structureSolid,
      solid: propSolid || structureSolid,
    };
  }

  // Sample the four biome fields at the tile center (same point the terrain
  // renderer samples, so solidity and rendering never disagree).
  const cx = (tx + 0.5) * TILE;
  const cz = (tz + 0.5) * TILE;
  const height = sampleHeight(cx, cz);
  const moisture = sampleMoisture(cx, cz);
  const temp = sampleTemperature(cx, cz);
  const corruption = sampleCorruption(cx, cz);
  const veil = corruption > VEIL_THRESHOLD;

  // Veil pockets are flat corrupted ground — open, prop-free, river-free.
  if (veil) {
    const biome = height > 0.25 ? "ember" : height < -0.25 ? "frost" : "obsidian";
    return {
      biome,
      water: "none",
      depth: 0,
      pass: false,
      road,
      propSolid: false,
      structureSolid: false,
      solid: false,
    };
  }

  // Rivers carve through everything else: a depth gradient from wadeable
  // banks to an impassable bed, with rare fords across the deep stretch.
  const channel = sampleRiverChannel(cx, cz);
  if (channel < RIVER_SHALLOW) {
    const deep = channel < RIVER_DEEP;
    const ford = deep && sampleFord(cx, cz) > FORD_THRESHOLD;
    const water: WaterKind = !deep ? "shallow" : ford ? "ford" : "deep";
    // Depth 0..1 across the whole channel: banks ~0.35, bed 1.
    const depth = Math.min(1, Math.max(0.25, 1 - channel / RIVER_SHALLOW));
    return {
      biome: "water",
      water,
      depth,
      pass: false,
      road,
      propSolid: false,
      structureSolid: false,
      // Shallow banks and fords are wadeable; only the deep bed blocks.
      solid: water === "deep",
    };
  }

  // Mountains: impassable rock except through the pass corridors.
  if (height > 0.6) {
    const pass = sampleMountainPass(cx, cz) > PASS_THRESHOLD;
    return {
      biome: "mountain",
      water: "none",
      depth: 0,
      pass,
      road,
      propSolid: false,
      structureSolid: false,
      solid: !pass,
    };
  }

  // Ocean / lake water: fully impassable (no swimming in this world).
  if (height < -0.4) {
    const depth = Math.min(1, Math.max(0.3, (-0.4 - height) / 0.5 + 0.3));
    return {
      biome: "water",
      water: "deep",
      depth,
      pass: false,
      road,
      propSolid: false,
      structureSolid: false,
      solid: true,
    };
  }

  // Ordinary ground: the biome's prop roll decides solidity. The roll mirrors
  // the terrain renderer exactly (same hash, same salt 999, same density).
  // A road surface clears the prop roll (a road never runs through a tree).
  const biomeKey = solveBiome(height, moisture, temp);
  const biome = getBiome(biomeKey);
  const propSolid =
    road === null &&
    biome !== undefined &&
    biome.prop !== "none" &&
    SOLID_PROPS.has(biome.prop) &&
    rand2(tx, tz, 999) < biome.propDensity;
  return {
    biome: biomeKey,
    water: "none",
    depth: 0,
    pass: false,
    road,
    propSolid,
    structureSolid: false,
    solid: propSolid,
  };
}

/**
 * True when tile (tx, tz) is corrupted Veil ground — the same center-point
 * corruption sample describeTile uses for its Veil branch. Placement code
 * (settlement rects) uses this to keep cities off corruption without having
 * to re-derive the threshold.
 */
export function isVeilTile(tx: number, tz: number): boolean {
  const cx = (tx + 0.5) * TILE;
  const cz = (tz + 0.5) * TILE;
  return sampleCorruption(cx, cz) > VEIL_THRESHOLD;
}

/**
 * The natural (non-Veil, non-river) biome solve, duplicated from biomes.ts so
 * this module stays a single dependency-light import for the hot paths. Kept
 * in sync by construction: the Veil + water + mountain branches above already
 * handled, so only the climate/wet-band tail remains.
 */
function solveBiome(height: number, moisture: number, temp: number): string {
  if (height < -0.32) return temp < -0.4 ? "snow" : "beach";
  if (temp < -0.45) return "snow";
  if (temp > 0.42 && moisture < -0.1) return "desert";
  if (moisture > 0.35 && height < 0.08) return "marsh";
  if (moisture > 0.18) return "forest";
  return "plains";
}

/** A memoized solidity query for the engine's hot paths (A*, occlusion, steps). */
export interface SolidityQuery {
  /** True when tile (tx, tz) is impassable. */
  isSolid(tx: number, tz: number): boolean;
  /** The inverse (convenience for A* walkability probes). */
  isWalkable(tx: number, tz: number): boolean;
  /** True when a world pixel lands on an impassable tile. */
  isSolidAtWorld(x: number, y: number): boolean;
  /** Full tile description (cached alongside the solidity answer). */
  describe(tx: number, tz: number): TileDescription;
  /** Drop the memo (e.g. after a site rebuild changes the structure map). */
  clearCache(): void;
}

/** Cache cap — the world is explored locally, so this never binds in practice. */
const CACHE_LIMIT = 60000;

/**
 * Build a cached solidity query over the given environment. The cache keeps
 * the per-frame hot paths (light occlusion raycasts, step checks, A*) cheap;
 * results are deterministic, so memoizing is always safe.
 */
export function createSolidityQuery(env: SolidityEnv = {}): SolidityQuery {
  const solidCache = new Map<number, boolean>();
  const descCache = new Map<number, TileDescription>();

  // Base-65536 positional packing — collision-free for |tx|, |tz| < 32768,
  // far beyond any session's travel (one tile per turn). Strays outside the
  // range wrap, so a pathological query can never alias a real tile's key.
  const packKey = (tx: number, tz: number): number => {
    const a = (((tx % 65536) + 65536) % 65536) | 0;
    const b = (((tz % 65536) + 65536) % 65536) | 0;
    return a * 65536 + b;
  };

  const describe = (tx: number, tz: number): TileDescription => {
    const k = packKey(tx, tz);
    let d = descCache.get(k);
    if (d === undefined) {
      d = describeTile(tx, tz, env);
      descCache.set(k, d);
      if (descCache.size > CACHE_LIMIT) descCache.clear();
    }
    return d;
  };

  return {
    describe,
    isSolid(tx: number, tz: number): boolean {
      const k = packKey(tx, tz);
      let s = solidCache.get(k);
      if (s === undefined) {
        s = describeTile(tx, tz, env).solid;
        solidCache.set(k, s);
        if (solidCache.size > CACHE_LIMIT) solidCache.clear();
      }
      return s;
    },
    isWalkable(tx: number, tz: number): boolean {
      return !this.isSolid(tx, tz);
    },
    isSolidAtWorld(x: number, y: number): boolean {
      return this.isSolid(Math.floor(x / TILE), Math.floor(y / TILE));
    },
    clearCache(): void {
      solidCache.clear();
      descCache.clear();
    },
  };
}
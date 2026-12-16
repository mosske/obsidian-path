/**
 * Biome definitions + solver for the naturalistic world (Milestone 1).
 *
 * The old world was three Veil-corrupted bands (obsidian / ember / frost) keyed
 * off height alone. The overhaul keeps those three as **rare, unnatural pockets**
 * (a lore bridge — the Veil still scars the map) but the world itself is now a
 * natural palette of biomes solved from four noise fields: **height**,
 * **moisture**, **temperature**, and the sparse **corruption** field.
 *
 * Each biome carries the ground palette the terrain renderer paints with plus the
 * dominant prop (tree / cactus / reed / rock / wave / sparkle) it scatters.
 */

import {
  sampleHeight,
  sampleMoisture,
  sampleTemperature,
  sampleCorruption,
} from "./noise";

/** Prop shapes the terrain renderer can scatter across a biome's tiles. */
export type PropKind =
  | "none"
  | "waves" // water: animated-looking crest dashes
  | "pebbles" // beach: shells + small stones
  | "tree" // forest / plains: oak + pine
  | "cactus" // desert: saguaro silhouettes
  | "sparkle" // snow: glinting frost points
  | "rock" // mountain: boulders + scree
  | "reeds"; // marsh: wetland grass clumps

export interface BiomeDef {
  key: string;
  name: string;
  /** Base ground fill (naturalistic, readable pixel palette). */
  color: string;
  /** Secondary grain / detail color painted into each tile. */
  detail: string;
  /** Dominant prop scattered across the biome. */
  prop: PropKind;
  /** 0..1 chance a given tile in this biome carries its prop. */
  propDensity: number;
  /** True for the three Veil-corrupted pockets (drive zone-glow + status effects). */
  veil?: boolean;
}

/**
 * Biome table. Colors are the palette the terrain renderer fills each tile with;
 * `detail` tints the per-tile grain so ground never reads as a flat fill.
 */
export const BIOMES: Record<string, BiomeDef> = {
  // --- Natural world -------------------------------------------------------
  water: { key: "water", name: "Water", color: "#1d5c73", detail: "#2d7d9a", prop: "waves", propDensity: 0.34 },
  beach: { key: "beach", name: "Beach", color: "#d8b877", detail: "#c2a05e", prop: "pebbles", propDensity: 0.12 },
  plains: { key: "plains", name: "Plains", color: "#79995a", detail: "#6a8a4c", prop: "tree", propDensity: 0.05 },
  forest: { key: "forest", name: "Forest", color: "#4e7a43", detail: "#3e6636", prop: "tree", propDensity: 0.22 },
  desert: { key: "desert", name: "Desert", color: "#d6b169", detail: "#c39c53", prop: "cactus", propDensity: 0.09 },
  snow: { key: "snow", name: "Snowfield", color: "#dde7ee", detail: "#c8d9e6", prop: "sparkle", propDensity: 0.24 },
  mountain: { key: "mountain", name: "Mountains", color: "#7c786c", detail: "#69665a", prop: "rock", propDensity: 0.18 },
  marsh: { key: "marsh", name: "Marsh", color: "#5a6d45", detail: "#49593a", prop: "reeds", propDensity: 0.26 },
  // --- Built ground (only reached via a site override, never from noise) ----
  town: { key: "town", name: "Town", color: "#8a8578", detail: "#7a756a", prop: "none", propDensity: 0 },
  // --- Farmland (Part B §2i B2: only reached via a settlement's farm ring —
  // cornfields and pastures are stamped onto the ring just outside each town
  // and city, never solved from noise). Prop-free: crops/livestock are site
  // objects, not scattered props, and roads paint right over the rows.
  corn: { key: "corn", name: "Cornfield", color: "#c2a03e", detail: "#a8872e", prop: "none", propDensity: 0 },
  pasture: { key: "pasture", name: "Pasture", color: "#6f9a4e", detail: "#5d8740", prop: "none", propDensity: 0 },
  // --- Veil-corrupted pockets (rare, unnatural) ----------------------------
  obsidian: { key: "obsidian", name: "Obsidian Wastes", color: "#16161b", detail: "#241f33", prop: "none", propDensity: 0, veil: true },
  ember: { key: "ember", name: "Ember Hollow", color: "#2e1713", detail: "#47201a", prop: "none", propDensity: 0, veil: true },
  frost: { key: "frost", name: "Frostreach", color: "#20323f", detail: "#2c4456", prop: "none", propDensity: 0, veil: true },
};

export function getBiome(key: string): BiomeDef | undefined {
  return BIOMES[key];
}

// --- Water depth rings (Part B, §2i B1) -----------------------------------------
//
// Water reads in three depth rings — a bright shore shelf hugging the coast,
// mid water, and near-black deeps — so continents carry visible depth
// gradients in BOTH the terrain renderer and the minimap (they share this
// palette; neither keeps its own copy). The ring a tile sits in comes from
// solidity.describeTile's 0..1 depth — rivers: bed = 1, banks ≈ 0.25; ocean:
// shelf ≈ 0.3, abyss = 1 — the exact gradient collision uses, so what you SEE
// is what blocks you.

/** Shore shelf — the bright ring at the waterline. */
export const WATER_SHORE = "#4aa3bd";
/** Mid water — the body color between shelf and deeps. */
export const WATER_MID = "#1d5c73";
/** Deeps — the near-black navy of river beds and open ocean. */
export const WATER_DEEP = "#0b3346";
/** Ford stretch — a warm brightening over wadeable river tiles. */
export const WATER_FORD = "#3f7d8a";

const WATER_SHORE_RGB = parseInt(WATER_SHORE.slice(1), 16);
const WATER_MID_RGB = parseInt(WATER_MID.slice(1), 16);
const WATER_DEEP_RGB = parseInt(WATER_DEEP.slice(1), 16);

/** Channel-wise lerp between two packed colors; t=0 -> a, t=1 -> b. */
function mixRgb(a: number, b: number, t: number): number {
  const f = Math.min(1, Math.max(0, t));
  const ar = (a >> 16) & 255;
  const ag = (a >> 8) & 255;
  const ab = a & 255;
  const br = (b >> 16) & 255;
  const bg = (b >> 8) & 255;
  const bb = b & 255;
  return (
    (Math.round(ar + (br - ar) * f) << 16) |
    (Math.round(ag + (bg - ag) * f) << 8) |
    Math.round(ab + (bb - ab) * f)
  );
}

/**
 * The water color for a tile's depth, graded through the three rings:
 * shore -> mid over depth 0..0.45, mid -> deep over 0.45..1.
 */
export function waterRingRgb(depth: number): number {
  const d = Math.min(1, Math.max(0, depth));
  return d < 0.45
    ? mixRgb(WATER_SHORE_RGB, WATER_MID_RGB, d / 0.45)
    : mixRgb(WATER_MID_RGB, WATER_DEEP_RGB, (d - 0.45) / 0.55);
}

/** Corruption above this reads as Veil-touched ground. */
const VEIL_THRESHOLD = 0.52;

/**
 * Solve the biome for a world point from the four noise fields. Order matters:
 * water and the shoreline band come first, then mountains, then the climate
 * bands (snow / desert), then the wet-band split (marsh / forest / plains).
 *
 * Exposed as a pure function of the four samples so it can be tested in
 * isolation; `biomeAt` is the world-coordinate convenience wrapper.
 */
export function biomeFor(
  height: number,
  moisture: number,
  temp: number,
  corruption: number,
): string {
  // Rare Veil pockets: corrupted ground overrides the natural biome entirely.
  if (corruption > VEIL_THRESHOLD) {
    if (height > 0.25) return "ember";
    if (height < -0.25) return "frost";
    return "obsidian";
  }
  // Water + shoreline first.
  if (height < -0.4) return "water";
  if (height < -0.32) return temp < -0.4 ? "snow" : "beach";
  // High ground is rocky mountain.
  if (height > 0.6) return "mountain";
  // Climate bands.
  if (temp < -0.45) return "snow";
  if (temp > 0.42 && moisture < -0.1) return "desert";
  // Wet-band split: low + very wet = marsh, wet = forest, drier = plains.
  if (moisture > 0.35 && height < 0.08) return "marsh";
  if (moisture > 0.18) return "forest";
  return "plains";
}

/**
 * World-coordinate biome lookup: samples all four noise fields at (x, z) and
 * resolves the biome key. This is the single entry point the terrain renderer,
 * the combat spawn table, and the status-effect system all share.
 */
export function biomeAt(x: number, z: number): string {
  return biomeFor(
    sampleHeight(x, z),
    sampleMoisture(x, z),
    sampleTemperature(x, z),
    sampleCorruption(x, z),
  );
}

/**
 * Legacy shim: the old world keyed everything off height alone. Kept so any
 * straggler caller keeps working during the transition, but new code should use
 * `biomeAt(x, z)`, which folds in moisture / temperature / corruption.
 */
export function heightToBiome(value: number): string {
  if (value < -0.35) return "frost";
  if (value > 0.45) return "ember";
  return "obsidian";
}
/**
 * Minimap frame store (Milestone 6, §2h — "Minimap + quest wayfinding").
 *
 * Pure + Phaser-free (like the rest of gameState/): the engine scene keeps
 * ONE frame fresh at ~4Hz in its update loop, and the React HUD polls this
 * singleton — no engine→React coupling beyond plain, renderable data.
 *
 * The frame is a square tile patch centered on the player: every cell's color
 * is precomputed from the world's single-source-of-truth solidity query (the
 * same module that blocks steps, routes A*, and occludes light), so the map
 * never shows a walkable lie. Wayfinding markers ride along as tile offsets
 * relative to the player — the town anchor (cyan), the tutorial portal while
 * the hero is near it (violet), and up to three living quest targets (gold);
 * the HUD clamps off-patch markers to the frame rim as guide arrows so the
 * player can never lose the way.
 */

import { getBiome, waterRingRgb, WATER_FORD } from "../systems/biomes";
import {
  ROAD_DIRT_COLOR,
  ROAD_STONE_COLOR,
  type TileDescription,
} from "../world/solidity";

/** A wayfinding marker: tile offset from the player + display label. */
export interface MinimapMarker {
  /** Tile delta from the player (east +x, south +z). */
  dx: number;
  dz: number;
  /** Human label (quest title / "Town" / "Portal") for the HUD's accessible description. */
  label: string;
  /** Quest targets read gold; the town anchor soft cyan; the portal violet. */
  kind: "quest" | "town" | "portal";
}

/** One throttled minimap snapshot (rebuilt wholesale by the engine, ~4Hz). */
export interface MinimapFrame {
  /** Patch radius in tiles (the frame is (radius*2+1)² cells). */
  radius: number;
  /** Edge length in cells (= radius*2+1). */
  size: number;
  /** Row-major CSS colors, iz-major: index = (dz + radius) * size + (dx + radius). */
  colors: string[];
  /** Row-major walkability (false = blocked: deep water, peak, tree, fence). */
  solids: boolean[];
  /** The player's tile — the exact center of the frame. */
  playerTile: { tx: number; tz: number };
  /** Active wayfinding markers (town / portal / quest targets), possibly empty. */
  markers: MinimapMarker[];
  /** Monotonic counter so the HUD can skip redundant redraws. */
  stamp: number;
}

// --- Precomputed tile colors ---------------------------------------------------

/** "#rrggbb" -> packed 0xRRGGBB. */
function hexToRgb(hex: string): number {
  return parseInt(hex.slice(1), 16);
}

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

/** Darken toward near-black (f>0) so solid tiles read as obstacles at a glance. */
function darken(color: number, f: number): number {
  const k = 1 - Math.min(1, Math.max(0, f));
  const r = Math.round(((color >> 16) & 255) * k);
  const g = Math.round(((color >> 8) & 255) * k);
  const b = Math.round((color & 255) * k);
  return (r << 16) | (g << 8) | b;
}

// Water palette (Part B §2i B1 depth rings): shared with the terrain renderer
// through biomes.ts — `waterRingRgb` (shore -> mid -> deep) + `WATER_FORD` —
// so the world and the corner map grade water identically by construction.
const FORD_TINT = hexToRgb(WATER_FORD);
/** Walkable saddle trail through the peaks. */
const PASS_COLOR = "#b3a276";
/** Bare peak rock — a touch darker than the mountain biome ground. */
const MOUNTAIN_COLOR = "#6f6b60";

/**
 * The minimap cell color for one tile description — graded for a ~4px cell:
 * water shades through the shared depth-ring gradient (bright shore shelf ->
 * near-black deeps = impassable), fords brighten (wadeable), road surfaces
 * (B2) read through the shared solidity palette — stone mains grey, dirt
 * branches brown — mountain passes read as a warm trail, and blocking props /
 * structures darken their tile so obstacles pop out of the palette.
 */
export function minimapTileColor(d: TileDescription): string {
  let rgb: number;
  if (d.water !== "none") {
    rgb = waterRingRgb(d.depth);
    if (d.water === "ford") rgb = mixRgb(rgb, FORD_TINT, 0.45);
  } else if (d.road === "stone") {
    // Roads outrank passes/mountains/biome: a stone main crossing a saddle
    // still reads as the road it is. Water stays first — a ford crossing is
    // honestly a ford.
    rgb = hexToRgb(ROAD_STONE_COLOR);
  } else if (d.road === "dirt") {
    rgb = hexToRgb(ROAD_DIRT_COLOR);
  } else if (d.pass) {
    rgb = hexToRgb(PASS_COLOR);
  } else if (d.biome === "mountain") {
    rgb = hexToRgb(MOUNTAIN_COLOR);
  } else {
    const biome = getBiome(d.biome);
    rgb = biome ? hexToRgb(biome.color) : 0x404040;
  }
  if (d.solid) rgb = darken(rgb, 0.42);
  return `#${rgb.toString(16).padStart(6, "0")}`;
}

// --- The store ------------------------------------------------------------------

class MinimapStore {
  private frame: MinimapFrame | null = null;

  /** Replace the current frame (engine side, ~4Hz). */
  public push(frame: MinimapFrame): void {
    this.frame = frame;
  }

  /** The latest frame, or null before the first engine push. */
  public get(): MinimapFrame | null {
    return this.frame;
  }

  /** Drop the frame (scene teardown / back to the title screen). */
  public reset(): void {
    this.frame = null;
  }
}

let singleton: MinimapStore | null = null;

/** The process-wide minimap store (the title screen clears it on exit). */
export function getMinimapStore(): MinimapStore {
  if (!singleton) singleton = new MinimapStore();
  return singleton;
}
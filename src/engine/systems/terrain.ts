import * as Phaser from "phaser";
import {
  biomeAt,
  getBiome,
  waterRingRgb,
  WATER_FORD,
  type BiomeDef,
  type PropKind,
} from "./biomes";
import {
  ROAD_DIRT_COLOR,
  ROAD_STONE_COLOR,
  SOLID_PROPS,
  type RoadKind,
  type TileDescription,
} from "../world/solidity";

/** Convert a "#rrggbb" hex string to a Phaser 0xRRGGBB color number. */
function hexToRgb(hex: string): number {
  return parseInt(hex.slice(1), 16);
}

/**
 * Deterministic 2D integer hash -> [0, 1). Stable per (ix, iz), so a tile's
 * grain and props never flicker as the camera pans or the player backtracks.
 */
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

// Water palette (Part B §2i B1): the world renderer and the minimap now share
// ONE depth-ring palette — `waterRingRgb` in biomes.ts (shore -> mid -> deep)
// plus `WATER_FORD` — so neither file keeps its own copy and they can never
// drift apart. Ford tint is resolved through the shared hex constant below.
const FORD_TINT = hexToRgb(WATER_FORD);
/** Walkable saddle trail through impassable peaks (mountain pass corridors). */
const PASS_PATH = 0xb3a276;
const PASS_PATH_LIGHT = 0xc9b98a;

/**
 * Road surfaces (Part B §2i B2): wide cobblestone mains between cities,
 * narrower packed-dirt branches to towns and villages. Base colors come from
 * the shared palette in solidity.ts (renderer + minimap, one truth); the
 * light/dark shades below are local texture variants. Roads are pure paint —
 * solidity clears blocking props on road tiles but never opens new ground, so
 * the painted surface is always exactly the walkable ground.
 */
const ROAD_STONE = hexToRgb(ROAD_STONE_COLOR);
const ROAD_STONE_LIGHT = 0xa59e8e;
const ROAD_STONE_DARK = 0x716c60;
const ROAD_SEAM = 0x57534a;
const ROAD_DIRT = hexToRgb(ROAD_DIRT_COLOR);
const ROAD_DIRT_LIGHT = 0xb28a5e;
const ROAD_DIRT_DARK = 0x7c5b3b;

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

/** Numeric-channel shade: lighten (f>0) / darken (f<0) a packed 0xRRGGBB. */
function shadeNum(c: number, f: number): number {
  let r = (c >> 16) & 255;
  let g = (c >> 8) & 255;
  let b = c & 255;
  if (f >= 0) {
    r += (255 - r) * f;
    g += (255 - g) * f;
    b += (255 - b) * f;
  } else {
    r *= 1 + f;
    g *= 1 + f;
    b *= 1 + f;
  }
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b);
}

/**
 * Bayer 4×4 ordered-dither matrix (row-major). The retro checkerboard threshold
 * grid: a cell paints when `BAYER4[r*4+c] / 16 < density`, which reads as a
 * soft graded dissolve between two flat colors — the classic pixel-art way to
 * blend biomes without muddying either one (Ultima VII / Tibia edge melts).
 */
const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/** Quantized depth ring (shore / mid / deep) — two water tiles in different rings dither at their border. */
function waterRing(depth: number): number {
  return depth < 0.45 ? 0 : depth < 0.75 ? 1 : 2;
}

/**
 * Depth-graded river/ocean fill (Part B §2i B1 depth rings): the shared
 * waterRingRgb gradient (bright shore shelf -> mid water -> near-black deeps)
 * over the solidity query's 0..1 depth — the exact gradient collision uses, so
 * what you SEE is what blocks you. Fords warm-brighten (wadeable, readable).
 */
function waterFill(d: TileDescription): number {
  let rgb = waterRingRgb(d.depth);
  if (d.water === "ford") rgb = mixRgb(rgb, FORD_TINT, 0.45);
  return rgb;
}

/**
 * Tile edge length in world pixels — the gameplay grid. Every turn-based step
 * (player, enemy) moves exactly one TILE, and the renderer paints one tile per
 * grid cell. Exported so entities can share the constant without importing the
 * whole renderer.
 */
// The canonical tile-grid constant now lives in the dependency-free
// src/engine/world/grid.ts (so pure site/town data can use it without
// pulling phaser into React graphs); imported + re-exported here so the
// many engine files that `import { TILE } from ".../terrain"` keep working.
import { TILE } from "../world/grid";
export { TILE };

/**
 * Procedural pixel-art terrain renderer (Milestone 1 overhaul).
 *
 * A plain (non-Scene) system owned by the GameScene: it holds ONE persistent
 * Graphics object pinned under everything else (depth -5) and repaints the
 * visible tile grid around the player whenever the tile anchor moves.
 *
 * Each visible tile is:
 *  1. filled with its biome's base color (the naturalistic palette from biomes.ts),
 *     rivers get the shared depth-ring gradient instead,
 *  2. textured with stable multi-tone stamps (B3a pixel pass): grass tufts,
 *     desert ripples, snow drifts, mountain scree, corn furrows — a per-biome
 *     tone ramp (base / light / lighter / dark / darker) so ground never reads
 *     as a flat fill,
 *  3. edge-dithered (B3a): where a neighbouring tile's ground differs, an
 *     ordered Bayer-4×4 dither band melts one biome into the other — land
 *     boundaries, foaming waterlines, and water depth-ring seams all blend
 *     instead of butting,
 *  4. scattered with a deterministic prop (tree / cactus / rock / reed / wave /
 *     sparkle / pebble) when the tile's hashed roll lands under the biome's
 *     prop density.
 *
 * Everything is drawn with crisp integer-aligned fillRects (no circles, no
 * strokes) so the world reads as hard pixel art under the game's nearest-neighbor
 * filtering. Props and texture stamps are stable per tile — walking back and
 * forth never reshuffles the forest.
 */
export class TerrainSystem {
  /** Tile edge length in world pixels — the gameplay grid (shared constant). */
  private readonly tile = TILE;

  private readonly scene: Phaser.Scene;
  private readonly gfx: Phaser.GameObjects.Graphics;

  /**
   * Per-biome tone ramp cache (B3a): base / light / lighter / dark / darker
   * packed colors derived once from the biome's color + detail, so every tile
   * of a biome paints from the same 5-step ramp — the multi-tone pixel-art
   * look without per-tile color math.
   */
  private readonly toneCache = new Map<
    string,
    { base: number; light: number; lighter: number; dark: number; darker: number }
  >();

  /** The biome currently under the player (or null before the first paint). */
  public biomeKey: string | null = null;

  /**
   * Optional render pipeline (e.g. "Light2D") applied to the terrain surface.
   * Assigned once by the scene when the lighting pipeline is live; the setter
   * forwards it to the persistent Graphics so ambient light reaches every tile.
   */
  private _tilePipeline: string | null = null;

  /**
   * Optional tile-description hook (Milestone 6): given a tile index, return
   * the world's single-source-of-truth description (biome, river depth,
   * mountain passes, props, site structures) from the scene's solidity query.
   * When wired, the renderer paints EXACTLY what blocks movement — depth-
   * graded rivers, pass corridors through peaks, and site ground all come
   * from the same module A* / steps / occlusion read. Unset = legacy noise
   * biome path (defensive fallback only).
   */
  public tileDescribe?: (ix: number, iz: number) => TileDescription | null;

  /** Last painted grid anchor + viewport, so identical frames skip the repaint. */
  private lastAnchorX = Number.NaN;
  private lastAnchorY = Number.NaN;
  private lastW = -1;
  private lastH = -1;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    // Pinned below enemies (depth 5) and the player (depth 10) so characters
    // always read on top of the ground, regardless of creation order.
    this.gfx = scene.add.graphics().setDepth(-5);
  }

  public get tilePipeline(): string | null {
    return this._tilePipeline;
  }

  public set tilePipeline(pipeline: string | null) {
    this._tilePipeline = pipeline;
    if (pipeline) this.gfx.setPipeline(pipeline);
  }

  /** Repaint the tile grid around the player (skips when nothing changed). */
  renderBiomeTiles(playerX: number, playerY: number): void {
    const vw = this.scene.scale.width;
    const vh = this.scene.scale.height;

    // Grid anchor = the player's tile cell. Repaint only when the anchor or the
    // viewport size changes — walking within one tile is free.
    const ax = Math.floor(playerX / this.tile);
    const ay = Math.floor(playerY / this.tile);
    if (ax === this.lastAnchorX && ay === this.lastAnchorY && vw === this.lastW && vh === this.lastH) {
      return;
    }
    this.lastAnchorX = ax;
    this.lastAnchorY = ay;
    this.lastW = vw;
    this.lastH = vh;

    const g = this.gfx;
    g.clear();

    const t = this.tile;
    // Base fill first (covers any seam while the camera lags the player).
    g.fillStyle(0x101418);
    g.fillRect(playerX - vw / 2 - t, playerY - vh / 2 - t, vw + t * 2, vh + t * 2);

    const x0 = Math.floor((playerX - vw / 2 - t) / t) * t;
    const x1 = playerX + vw / 2 + t;
    const y0 = Math.floor((playerY - vh / 2 - t) / t) * t;
    const y1 = playerY + vh / 2 + t;

    for (let wx = x0; wx <= x1; wx += t) {
      for (let wy = y0; wy <= y1; wy += t) {
        const ix = Math.round(wx / t);
        const iz = Math.round(wy / t);
        // Milestone 6: when wired, the solidity query is the SINGLE source of
        // truth — the tile's biome, river depth, mountain pass, blocking
        // props, and site ground all come from the same module A*, steps, and
        // light occlusion read, so the renderer never paints a walkable lie.
        // Null (query not built yet) falls back to the legacy noise biome.
        const desc = this.tileDescribe ? this.tileDescribe(ix, iz) : null;
        const biomeKey = desc ? desc.biome : biomeAt(wx + t / 2, wy + t / 2);
        const biome = getBiome(biomeKey);
        if (!biome) continue; // defensive: never happens with the current table
        this.drawTile(g, wx, wy, biome, ix, iz, desc);

        // Track the biome under the player's exact tile (harshness/warden hooks).
        if (wx <= playerX && wx + t > playerX && wy <= playerY && wy + t > playerY) {
          this.biomeKey = biomeKey;
        }
      }
    }
  }

  /** Force the next render to repaint (e.g. the solidity cache was cleared
   * after a site rebuild, or the tileDescribe hook was wired late). */
  public invalidate(): void {
    this.lastAnchorX = Number.NaN;
    this.lastAnchorY = Number.NaN;
  }

  /**
   * Fill one tile: base color (+ depth-graded water, mountain-pass trail),
   * stable grain, and props. With a tile description (M6) the blocking-prop
   * roll is gated on the solidity query's answer — the same hash, same salt —
   * so every tree/boulder drawn is a tree/boulder that blocks, and no visible
   * prop is ever walk-through.
   */
  private drawTile(
    g: Phaser.GameObjects.Graphics,
    wx: number,
    wy: number,
    biome: BiomeDef,
    ix: number,
    iz: number,
    desc: TileDescription | null,
  ): void {
    const t = this.tile;
    const isWater = desc ? desc.water !== "none" : biome.key === "water";

    // 1. Base ground — rivers get the depth gradient instead of a flat fill.
    g.fillStyle(desc && desc.water !== "none" ? waterFill(desc) : hexToRgb(biome.color));
    g.fillRect(wx, wy, t, t);

    // 2. Mountain pass: a warm saddle trail marks the walkable corridor
    //    through impassable peaks (solidity agrees: pass = walkable).
    if (desc && desc.pass) {
      g.fillStyle(PASS_PATH);
      g.fillRect(wx + 4, wy, t - 8, t);
      g.fillStyle(PASS_PATH_LIGHT);
      g.fillRect(wx + 8, wy + 6, t - 16, t - 12);
    }

    // 3. Ford stones: wadeable river tiles get a few bright crossing stones,
    //    so "you can cross here" reads before the player steps in.
    if (desc && desc.water === "ford") {
      g.fillStyle(0x9fb4ba);
      for (let k = 0; k < 3; k++) {
        const px = wx + 6 + Math.floor(rand2(ix, iz, 161 + k) * (t - 14));
        const py = wy + 6 + Math.floor(rand2(ix, iz, 171 + k) * (t - 14));
        g.fillRect(px, py, 5, 3);
      }
    }

    // 3b. Road surface (Part B §2i B2): stone mains / dirt branches repaint the
    // tile. Roads never alter walkability — solidity already cleared blocking
    // props on road tiles — so the painted surface is exactly the walkable
    // ground. Grain is skipped below so road texture never fights biome grain.
    if (desc && desc.road) {
      this.drawRoad(g, desc.road, wx, wy, ix, iz, biome);
    }

    // 4. Multi-tone ground texture (B3a pixel pass): stable per-tile stamps
    //    shaped per biome family (tufts / ripples / drifts / scree / corn
    //    furrows), painted from the biome's tone ramp. Water keeps its depth
    //    rings + wave crests; road tiles keep their own surface texture; pass
    //    trails stay clean corridors.
    if (!isWater && !(desc && desc.road) && !(desc && desc.pass)) {
      this.drawGroundTexture(g, biome, wx, wy, ix, iz);
    }

    // 4b. Edge transitions (B3a): ordered-dither bands where a neighbouring
    //    tile's ground differs — biome boundaries melt into each other,
    //    waterlines foam, and water depth rings blend. Needs the solidity
    //    query for neighbour truth (legacy fallback path skips them); roads
    //    keep their painted shoulders and are exempt.
    if (desc && this.tileDescribe && !desc.road) {
      this.drawEdgeTransitions(g, wx, wy, ix, iz, desc, biome);
    }

    // 5. Prop, when this tile's hashed roll lands under the biome's density.
    //    Blocking props (tree/cactus/boulder) draw EXACTLY when the solidity
    //    query says the tile is prop-solid (identical roll + salt 999); soft
    //    scatter (waves/reeds/sparkles/pebbles) keeps the plain density roll.
    if (biome.prop !== "none") {
      const roll = rand2(ix, iz, 999);
      const blocks = SOLID_PROPS.has(biome.prop);
      const show = blocks
        ? desc
          ? desc.propSolid
          : roll < biome.propDensity
        : roll < biome.propDensity;
      if (show) this.drawProp(g, biome.prop, wx, wy, ix, iz);
    }
  }

  /**
   * Paint one road tile (Part B §2i B2). Stone mains read as full-tile
   * cobblestone (grey base, stable quadrant mottling, dark seam cross); dirt
   * branches carve biome-colored shoulders on every edge without a road
   * neighbor, so a branch visibly narrows against the wide stone road. All
   * mottling is stable per tile — roads never shimmer as the camera pans.
   */
  private drawRoad(
    g: Phaser.GameObjects.Graphics,
    kind: RoadKind,
    wx: number,
    wy: number,
    ix: number,
    iz: number,
    biome: BiomeDef,
  ): void {
    const t = this.tile;
    if (kind === "stone") {
      // Cobblestone: grey base, stable per-quadrant light/dark cobbles, then
      // the dark seam cross on top so the stones read as set in mortar.
      g.fillStyle(ROAD_STONE);
      g.fillRect(wx, wy, t, t);
      for (let k = 0; k < 4; k++) {
        const r = rand2(ix, iz, 301 + k);
        if (r >= 0.52) continue;
        g.fillStyle(r < 0.3 ? ROAD_STONE_DARK : ROAD_STONE_LIGHT);
        g.fillRect(wx + (k & 1) * 32 + 4, wy + (k >> 1) * 32 + 4, 24, 24);
      }
      g.fillStyle(ROAD_SEAM);
      g.fillRect(wx + 31, wy, 2, t);
      g.fillRect(wx, wy + 31, t, 2);
      return;
    }

    // Packed dirt: warm brown base with stable trodden mottling...
    g.fillStyle(ROAD_DIRT);
    g.fillRect(wx, wy, t, t);
    for (let k = 0; k < 5; k++) {
      const px = wx + 2 + Math.floor(rand2(ix, iz, 321 + k) * (t - 12));
      const py = wy + 2 + Math.floor(rand2(ix, iz, 331 + k) * (t - 8));
      g.fillStyle(rand2(ix, iz, 341 + k) < 0.5 ? ROAD_DIRT_DARK : ROAD_DIRT_LIGHT);
      g.fillRect(px, py, 8, 4);
    }
    // ...then shoulders on open edges (no road neighbor on that side), so the
    // branch reads narrower than the stone main. Flush edges keep the trail
    // continuous through corners and junctions.
    const d = this.tileDescribe;
    if (!d) return;
    const shoulder = 7;
    g.fillStyle(hexToRgb(biome.color));
    if (d(ix, iz - 1)?.road == null) g.fillRect(wx, wy, t, shoulder);
    if (d(ix, iz + 1)?.road == null) g.fillRect(wx, wy + t - shoulder, t, shoulder);
    if (d(ix - 1, iz)?.road == null) g.fillRect(wx, wy, shoulder, t);
    if (d(ix + 1, iz)?.road == null) g.fillRect(wx + t - shoulder, wy, shoulder, t);
  }

  /**
   * The biome's 5-step tone ramp (B3a), derived once from its palette:
   * base = color, light/lighter = lifts, dark = detail color, darker = a
   * deeper press of it. Cached per biome key for the scene's lifetime.
   */
  private toneSet(biome: BiomeDef): { base: number; light: number; lighter: number; dark: number; darker: number } {
    let tones = this.toneCache.get(biome.key);
    if (!tones) {
      const base = hexToRgb(biome.color);
      const dark = hexToRgb(biome.detail);
      tones = {
        base,
        light: shadeNum(base, 0.1),
        lighter: shadeNum(base, 0.2),
        dark,
        darker: shadeNum(dark, -0.18),
      };
      this.toneCache.set(biome.key, tones);
    }
    return tones;
  }

  /**
   * Multi-tone ground texture (B3a): a few stable stamps per land tile,
   * shaped per biome family so every ground reads as hand-painted terrain —
   * grass tufts, wind ripples, snow drifts, mountain scree, plaza flagstones,
   * corn furrows with crop clumps, pasture tufts with the odd wildflower.
   * All stamps come from the tile's hash, so they never shimmer or reshuffle.
   */
  private drawGroundTexture(
    g: Phaser.GameObjects.Graphics,
    biome: BiomeDef,
    wx: number,
    wy: number,
    ix: number,
    iz: number,
  ): void {
    const t = this.tile;
    const tones = this.toneSet(biome);

    switch (biome.key) {
      case "corn": {
        // Furrow rows: vertical dark lines with crop clumps riding the rows.
        g.fillStyle(tones.dark);
        for (let rx = 6; rx < t - 4; rx += 11) g.fillRect(wx + rx, wy + 2, 2, t - 4);
        g.fillStyle(tones.lighter);
        for (let k = 0; k < 4; k++) {
          const rx = 6 + Math.floor(rand2(ix, iz, 401 + k) * 5) * 11;
          const ry = 6 + Math.floor(rand2(ix, iz, 411 + k) * (t - 14));
          g.fillRect(wx + rx - 2, wy + ry, 6, 2);
        }
        return;
      }
      case "pasture": {
        // Grass tufts + the occasional wildflower dot.
        this.drawTufts(g, wx, wy, ix, iz, 421, tones);
        if (rand2(ix, iz, 431) < 0.3) {
          const fx = wx + 8 + Math.floor(rand2(ix, iz, 432) * (t - 16));
          const fy = wy + 8 + Math.floor(rand2(ix, iz, 433) * (t - 16));
          g.fillStyle(rand2(ix, iz, 434) < 0.5 ? 0xe8d982 : 0xd8d2c2);
          g.fillRect(fx, fy, 2, 2);
        }
        return;
      }
      case "town": {
        // Plaza flagstones: a couple of dark seams + light chips, subtle.
        for (let k = 0; k < 2; k++) {
          const sx = wx + 6 + Math.floor(rand2(ix, iz, 441 + k) * (t - 20));
          const sy = wy + 6 + Math.floor(rand2(ix, iz, 451 + k) * (t - 20));
          g.fillStyle(tones.darker);
          if (rand2(ix, iz, 461 + k) < 0.5) g.fillRect(sx, sy, 14, 1);
          else g.fillRect(sx, sy, 1, 12);
        }
        g.fillStyle(tones.light);
        const cx = wx + 10 + Math.floor(rand2(ix, iz, 471) * (t - 20));
        const cy = wy + 10 + Math.floor(rand2(ix, iz, 472) * (t - 20));
        g.fillRect(cx, cy, 3, 2);
        return;
      }
      default:
        break;
    }

    // Family-shaped stamps for everything else.
    const family =
      biome.key === "desert" || biome.key === "beach"
        ? "ripple"
        : biome.key === "snow"
          ? "drift"
          : biome.key === "mountain"
            ? "scree"
            : biome.key === "marsh"
              ? "tuft"
              : "speckle";

    if (family === "tuft") {
      this.drawTufts(g, wx, wy, ix, iz, 481, tones);
    } else if (family === "ripple") {
      // Wind ripples / shore swales: paired offset dashes in the dark tones.
      for (let k = 0; k < 2; k++) {
        const px = wx + 6 + Math.floor(rand2(ix, iz, 491 + k) * (t - 20));
        const py = wy + 8 + Math.floor(rand2(ix, iz, 501 + k) * (t - 16));
        g.fillStyle(k === 0 ? tones.dark : tones.darker);
        g.fillRect(px, py, 8 + Math.floor(rand2(ix, iz, 511 + k) * 5), 1);
        g.fillRect(px + 3, py + 3, 6, 1);
      }
    } else if (family === "drift") {
      // Snow drifts: near-white mounds with a cool shadow line underneath.
      const shadow = shadeNum(tones.base, -0.08);
      for (let k = 0; k < 2; k++) {
        const px = wx + 6 + Math.floor(rand2(ix, iz, 521 + k) * (t - 22));
        const py = wy + 8 + Math.floor(rand2(ix, iz, 531 + k) * (t - 18));
        g.fillStyle(tones.lighter);
        g.fillRect(px, py, 10, 2);
        g.fillRect(px + 1, py + 2, 8, 1);
        g.fillStyle(shadow);
        g.fillRect(px + 1, py + 3, 8, 1);
      }
    } else if (family === "scree") {
      // Boulder scree: clustered 2px chips, alternating dark/light.
      for (let k = 0; k < 4; k++) {
        const px = wx + 6 + Math.floor(rand2(ix, iz, 541 + k) * (t - 12));
        const py = wy + 6 + Math.floor(rand2(ix, iz, 551 + k) * (t - 12));
        g.fillStyle(k % 2 === 0 ? tones.dark : tones.light);
        g.fillRect(px, py, 2 + Math.floor(rand2(ix, iz, 561 + k) * 2), 2);
      }
    } else {
      // Speckle: plains + the Veil pockets — sparse two-tone chips. The Veil
      // stays deliberately flat and ominous; the speckle is barely-there.
      for (let k = 0; k < 3; k++) {
        const px = wx + 4 + Math.floor(rand2(ix, iz, 571 + k) * (t - 10));
        const py = wy + 4 + Math.floor(rand2(ix, iz, 581 + k) * (t - 10));
        g.fillStyle(k % 2 === 0 ? tones.dark : tones.light);
        g.fillRect(px, py, 2, 2);
      }
    }
  }

  /** Three stable grass tufts: 2px blades, one companion per first tuft. */
  private drawTufts(
    g: Phaser.GameObjects.Graphics,
    wx: number,
    wy: number,
    ix: number,
    iz: number,
    salt: number,
    tones: { dark: number; light: number },
  ): void {
    const t = this.tile;
    for (let k = 0; k < 3; k++) {
      const px = wx + 6 + Math.floor(rand2(ix, iz, salt + k) * (t - 14));
      const py = wy + 6 + Math.floor(rand2(ix, iz, salt + 16 + k) * (t - 14));
      const h = 3 + Math.floor(rand2(ix, iz, salt + 32 + k) * 3);
      g.fillStyle(k === 1 ? tones.light : tones.dark);
      g.fillRect(px, py, 2, h);
      if (k === 0) g.fillRect(px + 3, py + 2, 2, Math.max(1, h - 2));
    }
  }

  /**
   * Ordered-dither transition band along one tile edge (B3a). Paints `color`
   * in a Bayer-4×4 checkerboard that thins from the edge inward (2px cells,
   * one density row per 2px), so two grounds meeting on this border dissolve
   * into each other instead of butting. `side`: 0=N 1=E 2=S 3=W.
   */
  private ditherBand(
    g: Phaser.GameObjects.Graphics,
    wx: number,
    wy: number,
    side: number,
    color: number,
    densities: readonly number[],
  ): void {
    const t = this.tile;
    g.fillStyle(color);
    for (let r = 0; r < densities.length; r++) {
      const threshold = densities[r];
      for (let c = 0; c < t / 2; c++) {
        if (BAYER4[(r & 3) * 4 + (c & 3)] / 16 >= threshold) continue;
        let x: number;
        let y: number;
        if (side === 0) {
          x = c * 2;
          y = r * 2;
        } else if (side === 2) {
          x = c * 2;
          y = t - (r + 1) * 2;
        } else if (side === 3) {
          x = r * 2;
          y = c * 2;
        } else {
          x = t - (r + 1) * 2;
          y = c * 2;
        }
        g.fillRect(wx + x, wy + y, 2, 2);
      }
    }
  }

  /**
   * Edge transitions (B3a): for every neighbour whose ground differs, dither
   * a band of the neighbour's color into this tile's edge —
   *  - land ↔ land: the neighbour biome's base color melts in,
   *  - water tile ↔ land: bright foam dithers over the water side,
   *  - land tile ↔ water: a wet dark strip hugs the bank + water dither,
   *  - water ↔ water across a depth ring: the neighbour's ring color blends.
   */
  private drawEdgeTransitions(
    g: Phaser.GameObjects.Graphics,
    wx: number,
    wy: number,
    ix: number,
    iz: number,
    desc: TileDescription,
    biome: BiomeDef,
  ): void {
    const d = this.tileDescribe;
    if (!d) return;
    const t = this.tile;
    const tones = this.toneSet(biome);
    const myWater = desc.water !== "none";
    // N, E, S, W neighbour offsets.
    const dxs = [0, 1, 0, -1];
    const dzs = [-1, 0, 1, 0];

    for (let s = 0; s < 4; s++) {
      const nb = d(ix + dxs[s], iz + dzs[s]);
      if (!nb || nb.road) continue;
      const nbWater = nb.water !== "none";
      if (nb.biome === biome.key && nbWater === myWater) continue;

      if (!myWater && !nbWater) {
        // Land ↔ land: the neighbour's base color dithers into ours.
        const nbBiome = getBiome(nb.biome);
        if (!nbBiome) continue;
        this.ditherBand(g, wx, wy, s, hexToRgb(nbBiome.color), [0.5, 0.3, 0.15]);
      } else if (myWater && !nbWater) {
        // Waterline: bright foam dithers over this (water) tile's edge.
        const foam = mixRgb(waterRingRgb(desc.depth), 0xffffff, 0.55);
        this.ditherBand(g, wx, wy, s, foam, [0.55, 0.35, 0.18]);
      } else if (myWater && nbWater) {
        // Depth-ring seam: blend toward the neighbour's ring color.
        if (waterRing(desc.depth) !== waterRing(nb.depth)) {
          this.ditherBand(g, wx, wy, s, waterRingRgb(nb.depth), [0.45, 0.25]);
        }
      } else {
        // Land ↔ water (we're land): a wet dark strip hugs our bank, then the
        // water's color dithers just inside it — the shore reads damp.
        g.fillStyle(tones.darker);
        if (s === 0) g.fillRect(wx, wy, t, 2);
        else if (s === 2) g.fillRect(wx, wy + t - 2, t, 2);
        else if (s === 3) g.fillRect(wx, wy, 2, t);
        else g.fillRect(wx + t - 2, wy, 2, t);
        this.ditherBand(g, wx, wy, s, waterRingRgb(nb.depth), [0.3, 0.15]);
      }
    }
  }

  /** Dispatch a tile's prop to its pixel-art drawer. */
  private drawProp(
    g: Phaser.GameObjects.Graphics,
    kind: PropKind,
    wx: number,
    wy: number,
    ix: number,
    iz: number,
  ): void {
    switch (kind) {
      case "tree":
        this.drawTree(g, wx, wy, ix, iz);
        break;
      case "cactus":
        this.drawCactus(g, wx, wy, ix, iz);
        break;
      case "rock":
        this.drawRock(g, wx, wy, ix, iz);
        break;
      case "reeds":
        this.drawReeds(g, wx, wy, ix, iz);
        break;
      case "waves":
        this.drawWaves(g, wx, wy, ix, iz);
        break;
      case "sparkle":
        this.drawSparkle(g, wx, wy, ix, iz);
        break;
      case "pebbles":
        this.drawPebbles(g, wx, wy, ix, iz);
        break;
      default:
        break;
    }
  }

  // --- Prop drawers (all crisp integer fillRects) ---------------------------

  /** Oak (rounded canopy) or pine (stacked triangles), hashed per tile. */
  private drawTree(g: Phaser.GameObjects.Graphics, wx: number, wy: number, ix: number, iz: number): void {
    const t = this.tile;
    const cx = wx + t / 2 + Math.floor((rand2(ix, iz, 51) - 0.5) * 18);
    const baseY = wy + t - 6;
    const isPine = rand2(ix, iz, 52) < 0.45;

    if (isPine) {
      // Trunk.
      g.fillStyle(0x6b4a2f);
      g.fillRect(cx - 2, baseY - 10, 4, 10);
      // Stacked canopy, widening toward the base (dark pine green).
      g.fillStyle(0x2f5231);
      g.fillRect(cx - 3, baseY - 32, 6, 6);
      g.fillRect(cx - 6, baseY - 26, 12, 6);
      g.fillRect(cx - 9, baseY - 20, 18, 6);
      g.fillRect(cx - 11, baseY - 14, 22, 8);
      // Lighter left-edge highlight.
      g.fillStyle(0x3a6b3c);
      g.fillRect(cx - 3, baseY - 30, 3, 4);
      g.fillRect(cx - 7, baseY - 18, 3, 4);
    } else {
      // Trunk.
      g.fillStyle(0x7a5233);
      g.fillRect(cx - 3, baseY - 12, 6, 12);
      // Rounded canopy from stacked rects.
      g.fillStyle(0x3a6b3c);
      g.fillRect(cx - 8, baseY - 28, 16, 6);
      g.fillRect(cx - 12, baseY - 22, 24, 8);
      g.fillRect(cx - 9, baseY - 14, 18, 6);
      // Sun-side highlight.
      g.fillStyle(0x4e8a4a);
      g.fillRect(cx - 7, baseY - 26, 7, 5);
      g.fillRect(cx - 10, baseY - 20, 5, 4);
    }
  }

  /** Saguaro silhouette: trunk + two upturned arms. */
  private drawCactus(g: Phaser.GameObjects.Graphics, wx: number, wy: number, ix: number, iz: number): void {
    const t = this.tile;
    const cx = wx + t / 2 + Math.floor((rand2(ix, iz, 61) - 0.5) * 14);
    const baseY = wy + t - 6;
    g.fillStyle(0x4a7c3f);
    g.fillRect(cx - 3, baseY - 28, 6, 28); // trunk
    // Left arm.
    g.fillRect(cx - 10, baseY - 20, 7, 4);
    g.fillRect(cx - 10, baseY - 27, 4, 11);
    // Right arm.
    g.fillRect(cx + 3, baseY - 15, 7, 4);
    g.fillRect(cx + 6, baseY - 22, 4, 11);
    // Vertical highlight ridge.
    g.fillStyle(0x5c9450);
    g.fillRect(cx - 1, baseY - 26, 2, 24);
  }

  /** Boulder: stacked gray rects with a lighter crown. */
  private drawRock(g: Phaser.GameObjects.Graphics, wx: number, wy: number, ix: number, iz: number): void {
    const t = this.tile;
    const cx = wx + t / 2 + Math.floor((rand2(ix, iz, 71) - 0.5) * 16);
    const baseY = wy + t - 8;
    g.fillStyle(0x69665a);
    g.fillRect(cx - 11, baseY - 8, 22, 8);
    g.fillRect(cx - 8, baseY - 13, 16, 5);
    g.fillRect(cx - 4, baseY - 16, 9, 3);
    // Sunlit top.
    g.fillStyle(0x8a8578);
    g.fillRect(cx - 6, baseY - 13, 9, 3);
    g.fillRect(cx - 3, baseY - 16, 5, 2);
  }

  /** Wetland grass: a few thin vertical reeds at hashed offsets. */
  private drawReeds(g: Phaser.GameObjects.Graphics, wx: number, wy: number, ix: number, iz: number): void {
    const t = this.tile;
    const baseY = wy + t - 4;
    g.fillStyle(0x46583a);
    for (let k = 0; k < 5; k++) {
      const rx = wx + 8 + Math.floor(rand2(ix, iz, 81 + k) * (t - 16));
      const h = 10 + Math.floor(rand2(ix, iz, 91 + k) * 16);
      g.fillRect(rx, baseY - h, 2, h);
    }
    // Darker seed tips.
    g.fillStyle(0x37452c);
    for (let k = 0; k < 5; k++) {
      const rx = wx + 8 + Math.floor(rand2(ix, iz, 81 + k) * (t - 16));
      const h = 10 + Math.floor(rand2(ix, iz, 91 + k) * 16);
      g.fillRect(rx, baseY - h, 2, 3);
    }
  }

  /** Water crest dashes — two stable horizontal highlights per tile. */
  private drawWaves(g: Phaser.GameObjects.Graphics, wx: number, wy: number, ix: number, iz: number): void {
    const t = this.tile;
    g.fillStyle(0x3f8fa8);
    for (let k = 0; k < 2; k++) {
      const rx = wx + 6 + Math.floor(rand2(ix, iz, 101 + k) * (t - 26));
      const ry = wy + 8 + Math.floor(rand2(ix, iz, 111 + k) * (t - 18));
      g.fillRect(rx, ry, 13, 2);
      g.fillRect(rx + 3, ry + 3, 7, 2);
    }
  }

  /** Frost glints: a few bright 2px points on the snow. */
  private drawSparkle(g: Phaser.GameObjects.Graphics, wx: number, wy: number, ix: number, iz: number): void {
    const t = this.tile;
    g.fillStyle(0xffffff);
    for (let k = 0; k < 3; k++) {
      const rx = wx + 6 + Math.floor(rand2(ix, iz, 121 + k) * (t - 12));
      const ry = wy + 6 + Math.floor(rand2(ix, iz, 131 + k) * (t - 12));
      g.fillRect(rx, ry, 2, 2);
    }
  }

  /** Beach scatter: a couple of small shells / stones. */
  private drawPebbles(g: Phaser.GameObjects.Graphics, wx: number, wy: number, ix: number, iz: number): void {
    const t = this.tile;
    g.fillStyle(0xb0925a);
    for (let k = 0; k < 2; k++) {
      const rx = wx + 8 + Math.floor(rand2(ix, iz, 141 + k) * (t - 16));
      const ry = wy + 8 + Math.floor(rand2(ix, iz, 151 + k) * (t - 16));
      g.fillRect(rx, ry, 4, 2);
      g.fillRect(rx + 1, ry - 1, 2, 1);
    }
  }
}
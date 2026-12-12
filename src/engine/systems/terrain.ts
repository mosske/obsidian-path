import * as Phaser from "phaser";
import { biomeAt, getBiome, type BiomeDef, type PropKind } from "./biomes";

/** Convert a "#rrggbb" hex string to a Phaser 0xRRGGBB color number. */
function hexToRgb(hex: string): number {
  return parseInt(hex.slice(1), 16);
}

/** Lighten (f>0) or darken (f<0) a hex color by a 0..1 factor; returns 0xRRGGBB. */
function shade(hex: string, f: number): number {
  const n = hexToRgb(hex);
  let r = (n >> 16) & 255;
  let g = (n >> 8) & 255;
  let b = n & 255;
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
 *  2. given a few stable "grain" pixels so ground never reads as a flat fill,
 *  3. scattered with a deterministic prop (tree / cactus / rock / reed / wave /
 *     sparkle / pebble) when the tile's hashed roll lands under the biome's
 *     prop density.
 *
 * Everything is drawn with crisp integer-aligned fillRects (no circles, no
 * strokes) so the world reads as hard pixel art under the game's nearest-neighbor
 * filtering. Props are stable per tile — walking back and forth never reshuffles
 * the forest.
 */
export class TerrainSystem {
  /** Tile edge length in world pixels — the gameplay grid (shared constant). */
  private readonly tile = TILE;

  private readonly scene: Phaser.Scene;
  private readonly gfx: Phaser.GameObjects.Graphics;

  /** The biome currently under the player (or null before the first paint). */
  public biomeKey: string | null = null;

  /**
   * Optional render pipeline (e.g. "Light2D") applied to the terrain surface.
   * Assigned once by the scene when the lighting pipeline is live; the setter
   * forwards it to the persistent Graphics so ambient light reaches every tile.
   */
  private _tilePipeline: string | null = null;

  /**
   * Optional site override (overhaul M3): given a tile index, return a forced
   * biome key (e.g. a town's paved ground) or null to fall through to the
   * procedural noise biome. Assigned by the scene from the SiteManager so
   * structured locations (tutorial glade, towns) read as built ground instead
   * of whatever the noise happened to produce there.
   */
  public tileBiomeOverride?: (ix: number, iz: number) => string | null;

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
        // Site override first (M3): structured ground (town/tutorial) wins over
        // the procedural noise biome; null falls through to the natural world.
        const forced = this.tileBiomeOverride?.(ix, iz);
        const biome = getBiome(forced ?? biomeAt(wx + t / 2, wy + t / 2));
        if (!biome) continue; // defensive: never happens with the current table
        this.drawTile(g, wx, wy, biome, ix, iz);

        // Track the biome under the player's exact tile (harshness/warden hooks).
        if (wx <= playerX && wx + t > playerX && wy <= playerY && wy + t > playerY) {
          this.biomeKey = biome.key;
        }
      }
    }
  }

  /** Fill one tile: base color + stable grain + optional prop. */
  private drawTile(
    g: Phaser.GameObjects.Graphics,
    wx: number,
    wy: number,
    biome: BiomeDef,
    ix: number,
    iz: number,
  ): void {
    const t = this.tile;

    // 1. Base ground.
    g.fillStyle(hexToRgb(biome.color));
    g.fillRect(wx, wy, t, t);

    // 2. Grain: a handful of stable darker/lighter pixels so the ground has
    //    texture without reading as noise. Subtle by design.
    const dark = shade(biome.color, -0.1);
    const light = shade(biome.color, 0.09);
    for (let k = 0; k < 4; k++) {
      const px = wx + 3 + Math.floor(rand2(ix, iz, k) * (t - 8));
      const py = wy + 3 + Math.floor(rand2(ix, iz, k + 16) * (t - 8));
      g.fillStyle(k % 2 === 0 ? dark : light);
      g.fillRect(px, py, 3, 3);
    }

    // 3. Prop, when this tile's hashed roll lands under the biome's density.
    if (biome.prop !== "none" && rand2(ix, iz, 999) < biome.propDensity) {
      this.drawProp(g, biome.prop, wx, wy, ix, iz);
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
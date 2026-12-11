import * as Phaser from "phaser";
import { sampleHeight } from "./noise";
import { getBiome, heightToBiome } from "./biomes";

/** Convert a "#rrggbb" hex string to a Phaser 0xRRGGBB color number. */
function hexToRgb(hex: string): number {
  return parseInt(hex.slice(1), 16);
}

/**
 * Procedural terrain renderer.
 *
 * A plain (non-Scene) system owned by the GameScene: it holds ONE persistent
 * Graphics object pinned under everything else (depth -5) and repaints the
 * visible tile grid around the player whenever the camera-relevant anchor
 * moves. As the player walks, each visible tile's world coordinate is sampled
 * through the height noise, mapped to a biome via biomes.ts rules, and filled
 * with that biome's palette color — so movement stays a cheap clear-and-refill
 * instead of the old destroy-and-recreate-every-frame churn (which also
 * crashed because a standalone Phaser.Scene is never booted and has no
 * display list to add objects to).
 */
export class TerrainSystem {
  /** Tile edge length in world pixels — matches the scene's gameplay tile. */
  private readonly tile = 64;

  private readonly scene: Phaser.Scene;
  private readonly gfx: Phaser.GameObjects.Graphics;

  /** The biome currently under the player (or null before the first paint). */
  public biomeKey: string | null = null;

  /**
   * Optional render pipeline (e.g. "Light2D") applied to the terrain surface.
   * Assigned once by the scene when the lighting pipeline is live; the setter
   * forwards it to the persistent Graphics so ambient light reaches every
   * tile with zero per-frame cost.
   */
  private _tilePipeline: string | null = null;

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

    // Grid anchor = the player's tile cell. Repaint only when the anchor or
    // the viewport size changes — walking within one tile is free.
    const ax = Math.round(playerX / this.tile);
    const ay = Math.round(playerY / this.tile);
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
    // Base fill first (covers any seam while the camera lags the player),
    // then the biome tiles on top, with a one-tile margin beyond the viewport.
    g.fillStyle(0x12101a);
    g.fillRect(playerX - vw / 2 - t, playerY - vh / 2 - t, vw + t * 2, vh + t * 2);

    const x0 = Math.floor((playerX - vw / 2 - t) / t) * t;
    const x1 = playerX + vw / 2 + t;
    const y0 = Math.floor((playerY - vh / 2 - t) / t) * t;
    const y1 = playerY + vh / 2 + t;

    for (let wx = x0; wx <= x1; wx += t) {
      for (let wy = y0; wy <= y1; wy += t) {
        // Noise height -> biome key -> palette entry.
        const biome = getBiome(heightToBiome(sampleHeight(wx + t / 2, wy + t / 2)));
        if (!biome) continue; // defensive: never happens with the current table
        g.fillStyle(hexToRgb(biome.color));
        g.fillRect(wx, wy, t, t);

        // Track the biome under the player's exact tile (harshness/warden hooks).
        if (wx <= playerX && wx + t > playerX && wy <= playerY && wy + t > playerY) {
          this.biomeKey = biome.key;
        }

        // Optional surface detail from the noise field.
        if (biome.key === "frost") {
          const h = sampleHeight(wx * 0.01, wy * 0.01);
          g.fillStyle(h < 0 ? 0xcfe8ff : 0xffffff);
          g.fillCircle(wx + t / 2, wy + t / 2, 6 + (-h) * 4);
        } else if (biome.key === "ember") {
          const h = sampleHeight(wx * 0.01, wy * 0.01);
          g.fillStyle(0xd94f3d);
          g.fillCircle(wx + t / 2, wy + t / 2, 6 + h * 5);
        }
      }
    }
  }
}
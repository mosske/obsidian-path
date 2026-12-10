import * as Phaser from "phaser";
import { sampleHeight } from "./noise";
import { getBiome, BIOMES, heightToBiome } from "./biomes";

/** Convert a "#rrggbb" hex string to a Phaser 0xRRGGBB color number. */
function hexToRgb(hex: string): number {
  return parseInt(hex.slice(1), 16);
}

/**
 * Procedural terrain renderer.
 *
 * As the player moves, this samples height noise at each visible tile's world
 * coordinate, maps it to a biome via biomes.ts rules, and paints colored Graphics
 * tiles around the viewport. Tiles are recycled as they enter/leave view so
 * movement stays cheap. The base layer is a single solid obsidian quad; each tile
 * overrides its fill color with its biome's palette entry (a "#rrggbb" string).
 */
export class TerrainSystem extends Phaser.Scene {
  private readonly cols = 8;
  private readonly rows = 8;
  private readonly tile = 64;

  /** Recycled per-frame so we never leak Graphics objects. */
  private tiles: Phaser.GameObjects.Graphics[] = [];

  private width = 0;
  private height = 0;

  constructor(width: number, height: number) {
    super({ key: "Terrain" });
    this.width = width;
    this.height = height;
  }

  create() {
    // Dark ground fill for the whole viewport (rendered behind everything).
    const base = this.add.graphics().setDepth(-10);
    base.fillStyle(0x12101a);
    base.fillRect(-this.width / 2, -this.height / 2, this.width, this.height);
    if (this.tilePipeline) base.setPipeline(this.tilePipeline);
  }

  /** The biome currently under the player (or null before the first paint). */
  public biomeKey: string | null = null;

  /**
   * Optional render pipeline (e.g. "Light2D") applied to every tile as it is
   * created. Tiles are destroyed and re-created each frame, so the pipeline
   * must be set here rather than as a one-off pass over live objects. Set to
   * null (the default) to keep terrain on the default pipeline.
   */
  public tilePipeline: string | null = null;

  /** Re-paint every tile around the current player position. */
  renderBiomeTiles(playerX: number, playerY: number) {
    // Recycle last frame's tiles (destroy them; they leave the view).
    for (const g of this.tiles) g.destroy();
    this.tiles.length = 0;

    const originX = Math.round(playerX / this.tile - 0.5 * this.cols);
    const originY = Math.round(playerY / this.tile - 0.5 * this.rows);

    for (let cx = 0; cx < this.cols; cx++) {
      for (let cy = 0; cy < this.rows; cy++) {
        const worldX = playerX + (cx - 0.5 * this.cols) * this.tile;
        const worldY = playerY + (cy - 0.5 * this.rows) * this.tile;

        // Noise height -> biome key -> palette entry.
        const biome = getBiome(heightToBiome(sampleHeight(worldX, worldY)));
        if (!biome) continue; // defensive: never happens with the current table
        this.biomeKey = biome.key;
        const color = hexToRgb(biome.color);

        // Pinned below the enemies (depth 5) and player (depth 10) so characters
        // always read on top of the ground tiles, regardless of creation order.
        const g = this.add.graphics().setDepth(-5);
        // Route through the lighting pipeline (Phase A: ambient day/night) —
        // tiles are re-created every frame, so this must happen here, per tile.
        if (this.tilePipeline) g.setPipeline(this.tilePipeline);
        g.fillStyle(color);
        g.fillRect(0, 0, this.tile, this.tile);
        g.setPosition(worldX, worldY);

        // Optional surface detail from the noise field.
        if (biome.key === "frost") {
          const h = sampleHeight(worldX * 0.01, worldY * 0.01);
          g.fillStyle(h < 0 ? 0xcfe8ff : 0xffffff);
          g.fillCircle(this.tile / 2, this.tile / 2, 6 + (-h) * 4);
        } else if (biome.key === "ember") {
          const h = sampleHeight(worldX * 0.01, worldY * 0.01);
          g.fillStyle(0xd94f3d);
          g.fillCircle(this.tile / 2, this.tile / 2, 6 + h * 5);
        }

        this.tiles.push(g);
      }
    }
  }

}

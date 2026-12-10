import * as Phaser from "phaser";
import type { Scene } from "phaser";

/**
 * Crisp pixel-art sprite pipeline.
 *
 * Every texture is baked into an off-scene graphics buffer (add:false) and the
 * game config sets `scale.pixelArt: true`, which applies nearest-neighbor
 * filtering globally so sprites never blur on high-DPI mobile screens — they
 * stay hard, blocky pixels regardless of viewport scale. All fills/strokes are
 * snapped to integer coordinates (1px primitives) so there is no sub-pixel
 * antialiasing.
 *
 * This module is the single source of truth for procedural placeholder art; the
 * AssetLoader catalog drives it, and Player/Enemy consume its frame builders.
 */
export class SpriteManager {
  constructor(private readonly scene: Scene) {}

  /** The off-scene graphics buffer currently being baked into (set per builder call). */
  private _g!: Phaser.GameObjects.Graphics;

  /** The graphics buffer the active builder is drawing into. */
  get currentGraphics(): Phaser.GameObjects.Graphics {
    return this._g;
  }

  /**
   * Bake a nearest-neighbor pixel-art texture of size w×h by drawing into an
   * off-scene graphics buffer with the provided callback. The draw closure must
   * use integer coordinates and 1px primitives (see fillRect/strokeRect).
   */
  async makeTexture(key: string, w: number, h: number, draw: (g: Phaser.GameObjects.Graphics) => void): Promise<void> {
    const g = this.scene.make.graphics({ x: 0, y: 0 }, false);
    this._g = g; // builders read the active buffer via currentGraphics()
    try {
      draw(g);
      await g.generateTexture(key, Math.round(w), Math.round(h));
    } finally {
      g.destroy();
    }
  }

  /** Build a sheet of `n` frames side-by-side into one texture (width = w*n). */
  async buildFrames(prefix: string, n: number, w: number, h: number, draw: (i: number) => void): Promise<string[]> {
    const keys: string[] = [];
    for (let i = 0; i < n; i++) {
      await this.makeTexture(`${prefix}_${i}`, w * (n > 1 ? i + 1 : 1), h, () => draw(i));
      keys.push(`${prefix}_${i}`);
    }
    return keys;
  }

  /** Fill a crisp square at integer coords (no sub-pixel blur). */
  fillRect(g: Phaser.GameObjects.Graphics, x: number, y: number, s: number, color: number): void {
    g.fillStyle(color, 1);
    g.fillRect(Math.round(x), Math.round(y), Math.round(s), Math.round(s));
  }

  /** Draw a crisp 1px rectangle outline (snapped to whole pixels). */
  strokeRect(g: Phaser.GameObjects.Graphics, x: number, y: number, w: number, h: number, color: number): void {
    g.lineStyle(1, color, 1);
    const x0 = Math.round(x) + 0.5;
    const y0 = Math.round(y) + 0.5;
    const w0 = Math.round(w) - 1;
    const h0 = Math.round(h) - 1;
    g.strokeRect(x0, y0, w0, h0);
  }

  /** Center a texture on (x,y). */
  center(scene: Scene, key: string, x: number, y: number): Phaser.GameObjects.Image {
    return scene.add.image(Math.round(x), Math.round(y), key).setOrigin(0.5, 0.5);
  }

  /** True once a texture has been generated under `key`. */
  exists(key: string): boolean {
    return this.scene.textures.exists(key);
  }
}

/** Canonical frame-name registry shared by the AssetLoader and every entity. */
export const PLAYER_FRAME_KEYS: string[] = [
  "idle_0",
  "idle_1",
  "walk_0",
  "walk_1",
  "walk_2",
  "walk_3",
  "attack_0",
  "attack_1",
  "attack_2",
];

/**
 * Enemy sprite texture keys. The flavor key doubles as the texture name, so the
 * CombatSystem's enemy pool and this registry stay in lockstep: an enemy of type
 * `wraith` draws from the `"wraith"` texture.
 */
export const ENEMY_SPRITE_KEYS: string[] = [
  "wraith", "imp", "frostWight", "boar", "wolf", "brute", "cultist",
];

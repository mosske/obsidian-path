import * as Phaser from "phaser";

/**
 * Shared crisp pixel-art drawing helpers (Milestone 1 pixel pass).
 *
 * Every character and prop is assembled from axis-aligned integer rectangles
 * ("parts") and rendered with a single dark outline so sprites read clearly
 * against any biome. The outline is produced with a two-pass technique: draw
 * every part expanded by one pixel in the outline colour, then draw the true
 * coloured parts on top — the dark ring survives only around the silhouette's
 * outer edge, giving clean outlined pixel art with no per-part inner borders.
 *
 * All coordinates are integers and all fills are 1px-aligned, so under the
 * game's nearest-neighbor filtering sprites stay hard and blocky on every DPI.
 */

/** A single coloured rectangle in sprite space. */
export interface PxPart {
  x: number;
  y: number;
  w: number;
  h: number;
  /** 0xRRGGBB fill colour. */
  c: number;
}

/** The universal sprite outline — near-black with a violet cast, reads on all biomes. */
export const OUTLINE = 0x14101c;

/** Fill a crisp integer-aligned rectangle. */
export function px(g: Phaser.GameObjects.Graphics, x: number, y: number, w: number, h: number, c: number): void {
  g.fillStyle(c, 1);
  g.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

/** Lighten (f>0) or darken (f<0) a 0xRRGGBB colour by a 0..1 factor. */
export function shadeInt(color: number, f: number): number {
  let r = (color >> 16) & 255;
  let g = (color >> 8) & 255;
  let b = color & 255;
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

/** Blend two 0xRRGGBB colours; t=0 -> a, t=1 -> b. */
export function mixInt(a: number, b: number, t: number): number {
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  const r = Math.round(ar + (br - ar) * t);
  const g = Math.round(ag + (bg - ag) * t);
  const bl = Math.round(ab + (bb - ab) * t);
  return (r << 16) | (g << 8) | bl;
}

/**
 * Render a part list with a single outer outline. `parts` must be ordered
 * back-to-front (painter's algorithm): later parts paint over earlier ones, so
 * put the head last, weapons on top, etc.
 */
export function drawParts(
  g: Phaser.GameObjects.Graphics,
  parts: PxPart[],
  outline: number = OUTLINE,
): void {
  // Pass 1: the silhouette — every part expanded 1px in the outline colour.
  g.fillStyle(outline, 1);
  for (const p of parts) {
    g.fillRect(Math.round(p.x) - 1, Math.round(p.y) - 1, Math.round(p.w) + 2, Math.round(p.h) + 2);
  }
  // Pass 2: the true colours, covering everything but the 1px rim.
  for (const p of parts) {
    g.fillStyle(p.c, 1);
    g.fillRect(Math.round(p.x), Math.round(p.y), Math.round(p.w), Math.round(p.h));
  }
}

/** Convenience: build a PxPart. */
export function part(x: number, y: number, w: number, h: number, c: number): PxPart {
  return { x, y, w, h, c };
}

/**
 * Bake a part list into a nearest-neighbor 32×32 texture under `key`.
 * Shared by the enemy catalogue and the NPC sprites. `generateTexture`
 * redraws even when the key exists (verified in Phaser source), so re-baking
 * on scene restart is safe.
 */
export function bakePartsTexture(scene: Phaser.Scene, key: string, parts: PxPart[]): void {
  const g = scene.make.graphics({ x: 0, y: 0 }, false);
  try {
    drawParts(g, parts);
    void g.generateTexture(key, 32, 32);
  } finally {
    g.destroy();
  }
}

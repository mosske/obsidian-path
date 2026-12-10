import * as Phaser from "phaser";
import type { LightingSystem } from "./LightingSystem";
import type { LightSourceRegistry } from "./LightSourceRegistry";
import type { OcclusionSystem } from "./OcclusionSystem";

/** Key of the pre-baked radial gradient used for soft light cut-outs. */
const GLOW_KEY = "shadow-glow";
/** Texture size in px — lights are scaled to this when cut out. */
const GLOW_SIZE = 128;
/** Cool blue-black of the darkness fill (never pure black: readability pillar). */
const DARK_COLOR = 0x0b1020;
/**
 * Depth of the mask. Above the player (10) and the juice graphics (5–8),
 * below the death banner (20) so critical readouts stay crisp at night.
 */
const MASK_DEPTH = 15;

/**
 * Shadow-mask darkness overlay (Lighting Phase D).
 *
 * Consumes the two earlier lighting phases and turns them into the classic
 * night look: a screen-space darkness veil whose alpha follows the sky
 * clock's ambient curve, punched through by every registered light —
 *
 * - **Soft pools** — unoccluded lights erase a pre-baked radial gradient
 *   (smooth falloff, intensity-scaled), so torches and glowing eyes read as
 *   pools of light in the dark.
 * - **Occlusion silhouettes** — when the OcclusionSystem returns a visibility
 *   polygon for a light (walls/doors in the way), the polygon itself is
 *   erased instead: light stops exactly at the silhouette, with a faint
 *   halo so blocked light still bleeds a little around edges.
 *
 * Screen-space mapping: the mask is a scroll-factor-0 RenderTexture sized to
 * the canvas; world positions are mapped through `camera.worldView` (the
 * camera never zooms in this game, so the mapping is a plain translate+scale).
 *
 * Renderer support: `RenderTexture.erase` works on **both** WebGL (ERASE
 * blend) and Canvas (`destination-out` compositing), so the night veil is
 * live even on the unlit Canvas fallback — only the Light2D tinting needs
 * WebGL. The mask simply stays hidden while the sky is bright.
 */
export class ShadowMaskSystem {
  private readonly scene: Phaser.Scene;
  private readonly lighting: LightingSystem;
  private readonly registry: LightSourceRegistry;
  private readonly occlusion: OcclusionSystem;

  /** Screen-space darkness veil. Hidden whenever the sky is bright. */
  private rt: Phaser.GameObjects.RenderTexture;
  /** Persistent off-list helpers reused every frame (no per-frame allocs). */
  private glowImg: Phaser.GameObjects.Image;
  private polyGfx: Phaser.GameObjects.Graphics;

  constructor(
    scene: Phaser.Scene,
    lighting: LightingSystem,
    registry: LightSourceRegistry,
    occlusion: OcclusionSystem,
  ) {
    this.scene = scene;
    this.lighting = lighting;
    this.registry = registry;
    this.occlusion = occlusion;

    this.ensureGlowTexture();

    const canvas = scene.scale.canvas;
    this.rt = scene.add
      .renderTexture(0, 0, canvas.width, canvas.height)
      .setOrigin(0, 0)
      .setScrollFactor(0)
      .setDepth(MASK_DEPTH)
      .setVisible(false);

    this.glowImg = scene.make.image({ key: GLOW_KEY });
    this.glowImg.setOrigin(0.5);
    this.polyGfx = scene.make.graphics({});
  }

  /**
   * Advance the veil one frame. Cheap when the sky is bright (a single
   * visibility check); otherwise one clear + fill + a handful of erases.
   */
  update(): void {
    const darkness = this.lighting.darkness;
    if (darkness <= 0.01) {
      if (this.rt.visible) this.rt.setVisible(false);
      return;
    }

    this.resizeIfNeeded();
    this.rt.setVisible(true);
    this.rt.clear();
    this.rt.fill(DARK_COLOR, darkness);

    const view = this.scene.cameras.main.worldView;
    // The camera never zooms in this game, so worldView is a pure translate
    // of the canvas; the scale factors keep the mapping honest if that ever
    // changes (zoom, ultrawide canvases, device-pixel-ratio shenanigans).
    const sx = this.rt.width / view.width;
    const sy = this.rt.height / view.height;

    this.registry.forEachSource((key, wx, wy, radius, color, intensity) => {
      const px = (wx - view.x) * sx;
      const py = (wy - view.y) * sy;
      // Cull lights well outside the viewport (plus their reach + margin).
      const margin = radius * Math.max(sx, sy) + 64;
      if (px < -margin || py < -margin || px > this.rt.width + margin || py > this.rt.height + margin) {
        return;
      }

      const vis = this.occlusion.compute(key, wx, wy, radius);
      if (vis.polygon.length > 0) {
        // Occluded (Phase C): erase the exact visibility silhouette so light
        // stops at walls/doors, plus a faint halo so blocked light still
        // bleeds around edges instead of cutting a hard vacuum.
        const g = this.polyGfx;
        g.clear();
        g.fillStyle(0xffffff, Math.min(1, 0.45 + vis.visibleFraction * 0.55));
        g.fillPoints(
          vis.polygon.map((p) => ({ x: (p.x - view.x) * sx, y: (p.y - view.y) * sy })),
          true,
        );
        this.rt.erase(g);
        this.eraseSoftPool(px, py, radius * 0.9, Math.max(sx, sy), intensity * 0.22);
      } else {
        // Fully visible: one soft gradient pool, alpha following the light's
        // (already flicker- and occlusion-scaled) intensity.
        this.eraseSoftPool(px, py, radius * 1.1, Math.max(sx, sy), Phaser.Math.Clamp(intensity, 0.25, 1) * 0.95);
      }
    });
  }

  /** Erase one soft radial pool at screen position (px, py). */
  private eraseSoftPool(
    px: number,
    py: number,
    radiusPx: number,
    scale: number,
    alpha: number,
  ): void {
    const img = this.glowImg;
    img.setPosition(px, py);
    img.setScale((radiusPx * 2 * scale) / GLOW_SIZE);
    img.setAlpha(alpha);
    this.rt.erase(img);
  }

  /** Keep the veil matched to the canvas across rotation/resize (RESIZE mode). */
  private resizeIfNeeded(): void {
    const canvas = this.scene.scale.canvas;
    if (canvas.width !== this.rt.width || canvas.height !== this.rt.height) {
      this.rt.resize(canvas.width, canvas.height);
    }
  }

  /**
   * Bake the radial-gradient cut-out texture once per session: a white core
   * fading to transparent. Erasing with it punches smooth, organic pools of
   * light out of the darkness veil instead of hard discs.
   */
  private ensureGlowTexture(): void {
    if (this.scene.textures.exists(GLOW_KEY)) return;
    const tex = this.scene.textures.createCanvas(GLOW_KEY, GLOW_SIZE, GLOW_SIZE);
    if (!tex) return;
    const ctx = tex.getContext();
    const half = GLOW_SIZE / 2;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(0.55, "rgba(255,255,255,0.55)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, GLOW_SIZE, GLOW_SIZE);
    tex.refresh();
  }

  /** Tear down (scene shutdown). */
  destroy(): void {
    this.glowImg.destroy();
    this.polyGfx.destroy();
    this.rt.destroy();
  }
}
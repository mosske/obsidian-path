import * as Phaser from "phaser";
import type { Scene } from "phaser";

/** A fading dodge-ghosting trail point (world coords + remaining alpha). */
interface TrailPoint {
  x: number;
  y: number;
  a: number;
  /** When set, the ghost is a tinted copy of this texture instead of a circle. */
  textureKey?: string;
  tint?: number;
}

/** An active attack-swing arc, decaying toward zero over its lifetime. */
interface Arc {
  ox: number; // origin (player position at swing start)
  oy: number;
  nx: number; // normalized facing direction
  ny: number;
  alpha: number; // current draw weight [0..1]
  until: number; // scene.time.now when it fully expires
  color?: number; // tint for the slash (defaults to white)
}

/**
 * Transient combat feedback — screen shake, a white hit-flash overlay, a fading
 * dodge-ghosting trail, an attack-swing arc, and death-burst particles.
 *
 * Decoupled from the Player/CombatSystem: it owns only rendering + timing intent
 * (onHit, addTrailPoint, addArc, deathBurst). The owning scene drives everything
 * once per frame via update(dt) and reads shakeX/shakeY to nudge the camera.
 */
export class EffectSystem {
  private readonly scene: Scene;

  /** Screen-shake offset (px), decays toward zero each frame. */
  public shakeX = 0;
  public shakeY = 0;

  /** White hit-flash overlay alpha [0..1], decays each frame. */
  private flashAlpha = 0;

  /** Absolute scene.time.now until which the whole frame is frozen (hit-stop). */
  private hitStopUntil = 0;

  /** Fading dodge trail points, pruned in update(). */
  private trail: TrailPoint[] = [];

  /** Active attack arcs, pruned in update(). */
  private arcs: Arc[] = [];

  /** Particle emitter for death-burst scatters (owns the "spark" texture). */
  private emitter?: Phaser.GameObjects.Particles.ParticleEmitter;

  // Rendering layers — created lazily on first use.
  private flashG?: Phaser.GameObjects.Graphics;
  private trailG?: Phaser.GameObjects.Graphics;
  private arcG?: Phaser.GameObjects.Graphics;

  constructor(scene: Scene) {
    this.scene = scene;
  }

  /** Lazily create the graphics layers and particle emitter (idempotent). */
  private ensure(): void {
    if (!this.flashG) this.flashG = this.scene.add.graphics().setDepth(8); // above enemies(5), below player(10)
    if (!this.trailG) this.trailG = this.scene.add.graphics().setDepth(6); // between enemies and player
    if (!this.arcG) this.arcG = this.scene.add.graphics().setDepth(7); // just behind the character
    if (!this.emitter) {
      this.emitter = this.scene.add.particles(0, 0, "spark", {
        speed: { min: 120, max: 320 },
        angle: { min: 0, max: 360 },
        scale: { start: 0.28, end: 0 },
        lifespan: 450,
        blendMode: Phaser.BlendModes.ADD,
      });
    }
  }

  /** Async one-time setup: generate the small radial "spark" texture. */
  async ensureSpark(): Promise<void> {
    if (this.scene.textures.exists("spark")) return;
    const g = this.scene.make.graphics({ x: 0, y: 0 }, false);
    g.fillStyle(0xffffff, 1);
    g.fillCircle(4, 4, 4);
    await g.generateTexture("spark", 8, 8);
  }

  /** Freeze the whole frame for `ms` (hit-stop weight on impact). */
  public hitStop(ms: number): void {
    this.hitStopUntil = this.scene.time.now + ms;
  }

  /** True while a hit-stop window is active — the scene skips update() then. */
  public isFrozen(): boolean {
    return this.hitStopUntil > this.scene.time.now;
  }

  /** Fire on impact: white flash overlay + screen shake (called by Player.takeDamage). */
  public onHit(colorHex: string, ms: number): void {
    // White screen-flash behind the character for a beat.
    this.flashAlpha = Math.min(0.65, this.flashAlpha + 0.5);
    // Nudge shake so impacts read as physical feedback (decays in update()).
    const intensity = Math.max(this.shakeX, this.shakeY);
    if (intensity < 28) {
      this.shakeX += 6;
      this.shakeY += 6;
    } else {
      this.shakeX = 28;
      this.shakeY = 28;
    }
    // Brief weight pause on impact (50–100ms).
    this.hitStop(45);
  }

  /** Current shake offset to apply to the camera this frame (decays internally). */
  public getShake(): { x: number; y: number } {
    const intensity = Math.max(this.shakeX, this.shakeY);
    if (intensity > 0) {
      this.shakeX *= 0.82;
      this.shakeY *= 0.82;
    } else {
      this.shakeX = 0;
      this.shakeY = 0;
    }
    return { x: this.shakeX, y: this.shakeY };
  }

  /** Record a dodge-ghosting trail point. When `textureKey` is given the ghost
   *  is a fading tinted copy of that texture (a sprite roll reads as an afterimage);
   *  otherwise it falls back to a translucent circle. */
  public addTrailPoint(x: number, y: number, opts?: { textureKey?: string; tint?: number }): void {
    this.trail.push({ x, y, a: 1, ...opts });
  }

  /** Current fading trail points for the scene to render. */
  public getTrail(): TrailPoint[] {
    return this.trail;
  }

  /** Record an attack-swing arc (origin + facing dir). Renders once per frame until it fades. */
  public addArc(ox: number, oy: number, dx: number, dy: number, color?: number): void {
    const len = Math.hypot(dx, dy) || 1;
    this.arcs.push({ ox, oy, nx: dx / len, ny: dy / len, alpha: 1, until: this.scene.time.now + 260, color });
  }

  /** Spawn a death-burst particle scatter at (x,y). */
  public deathBurst(x: number, y: number, count: number, colorHex: string): void {
    this.ensure();
    // Small additive sparks tinted to the enemy's palette accent.
    this.emitter!.setParticleScale(0.25);
    this.emitter!.setParticleTint(colorHexToRgb(colorHex));
    // Radial burst of `count` particles at the position.
    this.emitter!.explode(count, x, y);
  }

  /** Render + decay all juice each frame (called once by the scene). */
  public update(_time: number, delta: number): void {
    const dt = delta / 1000;
    const now = this.scene.time.now;

    // Decay shake toward zero.
    const intensity = Math.max(this.shakeX, this.shakeY);
    if (intensity > 0) {
      this.shakeX *= 0.82;
      this.shakeY *= 0.82;
    } else {
      this.shakeX = 0;
      this.shakeY = 0;
    }

    // Decay white flash overlay toward zero (rebuild when it changes).
    const fa = Math.max(0, this.flashAlpha - dt * 1.6);
    if (fa !== this.flashAlpha) {
      this.flashAlpha = fa;
      this.renderFlash();
    }

    // Fade + prune dodge trail points.
    for (let i = this.trail.length - 1; i >= 0; i--) {
      const p = this.trail[i];
      p.a -= dt * 3.2;
      if (p.a <= 0) {
        this.trail.splice(i, 1);
      }
    }

    // Fade + prune attack arcs.
    for (let i = this.arcs.length - 1; i >= 0; i--) {
      const a = this.arcs[i];
      if (now > a.until) {
        this.arcs.splice(i, 1);
        continue;
      }
      a.alpha -= dt * 2.6;
    }

    // Draw everything that survived the decay above.
    this.renderTrail();
    this.renderArcs();
  }

  /** Render the white hit-flash overlay — covers the full viewport, exactly. */
  private renderFlash(): void {
    if (!this.flashG) return;
    const cam = this.scene.cameras.main;
    this.flashG.clear();
    this.flashG.fillStyle(0xffffff, this.flashAlpha);
    // flashG is a world-space layer (scrollFactor 1) and the camera never
    // zooms here — so filling the rectangle anchored at the camera's world-
    // space view origin covers the screen exactly (scrollX/scrollY IS the
    // view's top-left in world coordinates). The old version read cam.x/cam.y
    // — the SCREEN-space viewport rectangle — which mis-anchored the flash
    // the moment the camera was fixed to true world-scroll centering.
    this.flashG.fillRect(cam.scrollX, cam.scrollY, cam.width, cam.height);
  }

  /** Render the fading dodge-ghosting trail. When a texture key is present each
   *  point becomes a translucent tinted copy of that sprite (a roll reads as an
   *  afterimage); otherwise it falls back to a translucent circle. */
  private renderTrail(): void {
    if (!this.trailG) return;
    this.trailG.clear();
    for (const p of this.trail) {
      const alpha = Math.min(1, Math.max(0, p.a));
      if (p.textureKey && this.scene.textures.exists(p.textureKey)) {
        // Tinted sprite afterimage. fillImage is available on Phaser 3.60+.
        try {
          (this.trailG as unknown as { fillImage?: (x: number, y: number, key: string) => void }).fillImage?.(
            p.x,
            p.y,
            p.textureKey!,
          );
        } catch {
          this.fallbackCircle(p.x, p.y, alpha);
        }
      } else {
        const r = Math.max(2, 16 * alpha);
        this.trailG.fillStyle(0xdfe7f5, alpha);
        this.trailG.fillCircle(p.x, p.y, r);
      }
    }
  }

  private fallbackCircle(x: number, y: number, alpha: number): void {
    if (!this.trailG) return;
    const r = Math.max(2, 16 * alpha);
    this.trailG.fillStyle(0xdfe7f5, alpha);
    this.trailG.fillCircle(x, y, r);
  }

  /** Render the attack-swing arc as a directional slash behind the character. */
  private renderArcs(): void {
    if (!this.arcG) return;
    this.arcG.clear();
    for (const a of this.arcs) {
      const alpha = Math.max(0, a.alpha);
      // A tapered slash from origin in the facing direction; tinted by the equipped weapon when given.
      this.arcG.lineStyle(12 * (alpha + 0.3), a.color ?? 0xffffff, alpha);
      this.arcG.moveTo(a.ox, a.oy);
      this.arcG.lineTo(a.ox + a.nx * 74, a.oy + a.ny * 74);
      this.arcG.strokePath();
    }
  }

  /** Tear down all juice layers and stop the particle emitter. */
  public destroy(): void {
    for (const g of [this.flashG, this.trailG, this.arcG]) if (g) g.destroy();
    this.emitter?.killAll();
    this.trail.length = 0;
    this.arcs.length = 0;
  }
}

/** Convert a "#rrggbb" hex string to a Phaser 0xRRGGBB color number. */
function colorHexToRgb(hex: string): number {
  return parseInt(hex.slice(1), 16);
}

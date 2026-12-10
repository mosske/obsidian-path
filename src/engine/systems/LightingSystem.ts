import * as Phaser from "phaser";

/** Named phase of the day/night cycle, exposed for future NPC/monster schedules. */
export type DayPhase = "dawn" | "day" | "dusk" | "night";

/** One ambient keyframe: a point on the 0..1 day curve and its RGB multiplier. */
interface AmbientKeyframe {
  /** Time-of-day position, 0..1 (0 = dawn, 0.5 = noon, wraps). */
  t: number;
  /** Ambient RGB multipliers applied to every lit surface (0..1 each). */
  rgb: [number, number, number];
}

/**
 * Full day/night cycle length in real milliseconds. Four minutes per in-game
 * day keeps the cycle observable in a single play session without strobing.
 */
const DEFAULT_DAY_LENGTH_MS = 240_000;

/** Start mid-morning: the first impression of the world is daylight. */
const DEFAULT_START_T = 0.3;

/**
 * Ambient light curve. The Light2D shader multiplies every lit surface by the
 * ambient color (output = texture × tint × ambient), so these values act as
 * brightness/tint multipliers. Night bottoms out around 45% brightness with a
 * cool blue tint — clearly night, but terrain and characters stay readable
 * (the "crisp at night" pillar). Warm dawn/dusk tones echo the ember accent
 * without tinting the whole world orange.
 */
const AMBIENT_KEYFRAMES: AmbientKeyframe[] = [
  { t: 0.0, rgb: [0.93, 0.7, 0.5] }, // dawn — warm amber horizon
  { t: 0.14, rgb: [1.0, 0.96, 0.88] }, // morning — soft warm white
  { t: 0.5, rgb: [1.0, 1.0, 1.0] }, // noon — full brightness
  { t: 0.7, rgb: [1.0, 0.87, 0.7] }, // golden hour
  { t: 0.8, rgb: [0.8, 0.58, 0.48] }, // dusk — ember twilight
  { t: 0.88, rgb: [0.45, 0.5, 0.64] }, // nightfall — cool blue
  { t: 0.94, rgb: [0.42, 0.47, 0.62] }, // deep night (readability floor)
  { t: 1.0, rgb: [0.93, 0.7, 0.5] }, // wrap back to dawn
];

/**
 * Per-biome ambient color bleed (Lighting Phase D). Multiplied into the sky
 * clock's ambient curve so each biome tints the whole world's light: the
 * Veil-corrupted wastes lean violet, the ember hollows warm, the frostreach
 * cools. Naturalistic biomes (when they arrive) simply map to no tint.
 */
export const BIOME_AMBIENT_TINTS: Record<string, [number, number, number]> = {
  obsidian: [0.9, 0.84, 1.0], // violet-tinged wastes
  ember: [1.0, 0.9, 0.82], // warm hollows
  frost: [0.86, 0.95, 1.0], // cold reach
};

/**
 * Dynamic ambient lighting + sky clock (Lighting Phase A).
 *
 * Two responsibilities, deliberately kept separate from the point-light work
 * that lands in Phases B/C:
 *
 * 1. **SkyClock** — advances a 0..1 time-of-day value and maps it to a
 *    DayPhase, exposing `timeOfDay`/`currentPhase` plus an `onPhaseChange`
 *    callback that future NPC schedules, monster spawn tables, and town
 *    guards will hook into.
 *
 * 2. **Ambient controller** — drives Phaser's native Light2D pipeline ambient
 *    color (`scene.lights.setAmbientColor`), smoothly cycling dawn → day →
 *    dusk → night. Only game objects explicitly routed through `lightify()`
 *    are affected; HUD chrome, overlays, and floating text stay on the default
 *    pipeline so they remain crisp at any hour.
 *
 * Graceful degradation: the Light2D pipeline is WebGL-only. On a Canvas
 * renderer (or any failure to enable) `active` stays false, the clock keeps
 * ticking (schedules still work), and the world simply renders unlit — no
 * gameplay impact.
 */
export class LightingSystem {
  private readonly scene: Phaser.Scene;
  private readonly dayLengthMs: number;

  /** Time-of-day 0..1. 0 = dawn, 0.5 = noon; wraps every `dayLengthMs`. */
  private t = DEFAULT_START_T;
  /** Interpolated ambient RGB for the current time-of-day (biome-tinted). */
  private ambient: [number, number, number] = [1, 1, 1];
  /** Optional per-biome color bleed, multiplied into the ambient curve. */
  private biomeTint: [number, number, number] | null = null;
  private phase: DayPhase = "day";

  /** True only when the WebGL Light2D pipeline is actually live this session. */
  public readonly active: boolean;

  /** Fired once per phase transition — the schedule hook for future systems. */
  public onPhaseChange: ((phase: DayPhase, t: number) => void) | null = null;

  constructor(scene: Phaser.Scene, dayLengthMs: number = DEFAULT_DAY_LENGTH_MS) {
    this.scene = scene;
    this.dayLengthMs = Math.max(1000, dayLengthMs);
    this.active = this.tryEnable();
    this.ambient = this.tint(this.sampleAmbient(this.t));
    this.phase = this.phaseFor(this.t);
    if (this.active) this.applyAmbient();
  }

  /** Enable the Light2D pipeline if (and only if) the renderer supports it. */
  private tryEnable(): boolean {
    try {
      if (this.scene.game.renderer.type !== Phaser.WEBGL) return false;
      this.scene.lights.enable();
      return true;
    } catch {
      // Canvas renderer / headless / missing pipeline: render unlit, never crash.
      return false;
    }
  }

  /**
   * Advance the sky clock and push the new ambient color to the pipeline.
   * Call once per frame with the frame delta in milliseconds. Time passes
   * regardless of hit-stop or pause states — the world keeps its own hours.
   */
  update(deltaMs: number): void {
    this.t = (this.t + deltaMs / this.dayLengthMs) % 1;
    this.ambient = this.tint(this.sampleAmbient(this.t));

    const next = this.phaseFor(this.t);
    if (next !== this.phase) {
      this.phase = next;
      this.onPhaseChange?.(next, this.t);
    }

    if (this.active) this.applyAmbient();
  }

  /** Current time-of-day, 0..1 (0 = dawn, 0.5 = noon). For schedules + HUD. */
  get timeOfDay(): number {
    return this.t;
  }

  /** Current day phase. For schedules + HUD. */
  get currentPhase(): DayPhase {
    return this.phase;
  }

  /**
   * Current darkness level 0..~0.44 derived from the ambient curve's
   * luminance — the ShadowMaskSystem's veil alpha (Phase D). Bright noon
   * (luminance 1) yields 0; deep night bottoms out around 0.44, enough to
   * read as night without swallowing the world (readability pillar).
   */
  get darkness(): number {
    const [r, g, b] = this.ambient;
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const raw = (0.92 - lum) / 0.92;
    return Math.max(0, Math.min(1, raw)) * 0.88;
  }

  /**
   * Set (or clear) the per-biome ambient color bleed (Phase D). The tint is
   * multiplied into the sky clock's ambient curve — e.g. violet-tinged light
   * in the Veil-corrupted wastes. Pass null for untinted (naturalistic)
   * biomes. Takes effect on the next frame.
   */
  setBiomeTint(tint: [number, number, number] | null): void {
    this.biomeTint = tint;
  }

  /** Multiply a biome tint into an ambient sample (clamped for hex safety). */
  private tint(ambient: [number, number, number]): [number, number, number] {
    if (!this.biomeTint) return ambient;
    const [tr, tg, tb] = this.biomeTint;
    return [
      Math.min(1, ambient[0] * tr),
      Math.min(1, ambient[1] * tg),
      Math.min(1, ambient[2] * tb),
    ];
  }

  /** Current ambient color as a 0xRRGGBB number (HUD/debug reads). */
  get ambientHex(): number {
    const [r, g, b] = this.ambient;
    return (Math.round(r * 255) << 16) | (Math.round(g * 255) << 8) | Math.round(b * 255);
  }

  /**
   * Route a game object through the Light2D pipeline so ambient light (and,
   * in Phase B/C, point lights) affect it. No-op when the pipeline isn't
   * live, and safe to call with null (an entity whose sprite isn't baked
   * yet). Never call this on HUD chrome, overlays, or text — those stay on
   * the default pipeline for crisp readability at every hour.
   */
  lightify(obj: Phaser.GameObjects.GameObject | null): void {
    if (!this.active || !obj) return;
    const o = obj as unknown as { setPipeline?: (pipeline: string) => void };
    o.setPipeline?.("Light2D");
  }

  /** Push the interpolated ambient color into Phaser's LightManager. */
  private applyAmbient(): void {
    this.scene.lights.setAmbientColor(this.ambientHex);
  }

  /** Piecewise-linear interpolation across the ambient keyframe curve. */
  private sampleAmbient(t: number): [number, number, number] {
    const frames = AMBIENT_KEYFRAMES;
    let a = frames[0];
    let b = frames[frames.length - 1];
    for (let i = 0; i < frames.length - 1; i++) {
      if (t >= frames[i].t && t <= frames[i + 1].t) {
        a = frames[i];
        b = frames[i + 1];
        break;
      }
    }
    const span = b.t - a.t || 1;
    const k = (t - a.t) / span;
    return [
      a.rgb[0] + (b.rgb[0] - a.rgb[0]) * k,
      a.rgb[1] + (b.rgb[1] - a.rgb[1]) * k,
      a.rgb[2] + (b.rgb[2] - a.rgb[2]) * k,
    ];
  }

  /** Map time-of-day to a named phase (schedule hook granularity). */
  private phaseFor(t: number): DayPhase {
    if (t < 0.12) return "dawn";
    if (t < 0.7) return "day";
    if (t < 0.88) return "dusk";
    return "night";
  }
}
import * as Phaser from "phaser";

/** Named phase of the day/night cycle, exposed for future NPC/monster schedules. */
export type DayPhase = "dawn" | "day" | "dusk" | "night";

/** One ambient keyframe: a point on the 24-hour clock and its RGB multiplier. */
interface AmbientKeyframe {
  /** Hour of day (0..24; out-of-range values are wrap copies for midnight). */
  h: number;
  /** Ambient RGB multipliers applied to every lit surface (0..1 each). */
  rgb: [number, number, number];
}

/**
 * Full day/night cycle length in real milliseconds: **40 real minutes per
 * in-game day** (classic-RPG pacing). Day (06:00–18:00) and night (18:00–06:00)
 * each get 20 real minutes; one in-game hour is exactly 100 real seconds, so
 * the HUD clock's minute hand visibly creeps (~4.2s per in-game minute).
 */
const DEFAULT_DAY_LENGTH_MS = 2_400_000;

/** Start at 09:00 on Day 1 — the first impression of the world is morning light. */
const DEFAULT_START_HOUR = 9;

/**
 * Ambient light curve, keyed by hour-of-day. The Light2D shader multiplies
 * every lit surface by the ambient color (output = texture × tint × ambient),
 * so these values act as brightness/tint multipliers. Night bottoms out around
 * 45% brightness with a cool blue tint — clearly night, but terrain and
 * characters stay readable (the "crisp at night" pillar). Warm dawn/dusk tones
 * echo the ember accent without tinting the whole world orange.
 *
 * The list spans -2.5..29 so sampling can interpolate across midnight: hours
 * are normalized into [5, 29) before lookup (see `sampleAmbient`).
 */
const AMBIENT_KEYFRAMES: AmbientKeyframe[] = [
  { h: -2.5, rgb: [0.42, 0.47, 0.62] }, // (wrap) deep night before midnight
  { h: 5, rgb: [0.93, 0.7, 0.5] }, // dawn — warm amber horizon
  { h: 7.5, rgb: [1.0, 0.96, 0.88] }, // morning — soft warm white
  { h: 12, rgb: [1.0, 1.0, 1.0] }, // noon — full brightness
  { h: 15.5, rgb: [1.0, 0.87, 0.7] }, // golden hour
  { h: 17.5, rgb: [0.8, 0.58, 0.48] }, // dusk — ember twilight
  { h: 19, rgb: [0.45, 0.5, 0.64] }, // nightfall — cool blue
  { h: 21.5, rgb: [0.42, 0.47, 0.62] }, // deep night (readability floor)
  { h: 29, rgb: [0.93, 0.7, 0.5] }, // (wrap) dawn of the next day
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
 * Dynamic ambient lighting + classic-RPG sky clock (Lighting Phase A, revised).
 *
 * Three responsibilities, deliberately kept separate from the point-light work:
 *
 * 1. **SkyClock** — tracks a true 24-hour clock (`hour`, 00:00–23:59) and an
 *    in-game **day count**, advancing a full cycle every 40 real minutes.
 *    Time is stored internally as `t` (0..1, where 0 = midnight and hour =
 *    t × 24) so wrapping arithmetic stays trivial. Maps to a DayPhase with
 *    smooth dawn (06:00–08:00) and dusk (16:00–18:00) transitions inside the
 *    user-facing day/night split of 06:00–18:00 / 18:00–06:00. Exposes
 *    `onPhaseChange` — the schedule hook NPC routines, monster activity
 *    windows, and merchant camping cycles will ride.
 *
 * 2. **Fast-forward** — `advanceHours()` jumps the clock (the Sleep & Wait
 *    system's engine-side primitive) and `setTime()` restores a saved clock.
 *    Both re-fire `onPhaseChange` when the phase shifts, so lighting, the
 *    shadow-mask veil, and night aggression sync immediately after a rest.
 *
 * 3. **Ambient controller** — drives Phaser's native Light2D pipeline ambient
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

  /** Time-of-day 0..1. 0 = midnight (00:00), 0.5 = noon; wraps daily. */
  private t = DEFAULT_START_HOUR / 24;
  /** In-game day counter (1-based), persisted across saves. */
  private _day = 1;
  /** Interpolated ambient RGB for the current time-of-day (biome-tinted). */
  private ambient: [number, number, number] = [1, 1, 1];
  /** Optional per-biome color bleed, multiplied into the ambient curve. */
  private biomeTint: [number, number, number] | null = null;
  private phase: DayPhase = "day";

  /** True only when the WebGL Light2D pipeline is actually live this session. */
  public readonly active: boolean;

  /** Fired once per phase transition — the schedule hook for future systems. */
  public onPhaseChange: ((phase: DayPhase, t: number) => void) | null = null;

  /** Fired once each time the clock crosses midnight (day count increments). */
  public onDayChange: ((day: number) => void) | null = null;

  constructor(scene: Phaser.Scene, dayLengthMs: number = DEFAULT_DAY_LENGTH_MS) {
    this.scene = scene;
    this.dayLengthMs = Math.max(1000, dayLengthMs);
    this.active = this.tryEnable();
    this.ambient = this.tint(this.sampleAmbient(this.hour));
    this.phase = this.phaseFor(this.hour);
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
    this.advanceHours(deltaMs / (this.dayLengthMs / 24));
  }

  /**
   * Fast-forward the clock by `hours` (the Sleep & Wait primitive). Wraps
   * cleanly across midnight — each crossing increments the day count and
   * fires `onDayChange` — then re-evaluates the phase, firing `onPhaseChange`
   * once if the phase shifted (lighting, veil, and night aggression all sync
   * on their existing hooks). Hours beyond 24 are allowed (multi-day rests).
   */
  advanceHours(hours: number): void {
    if (!(hours > 0)) return;
    this.t += hours / 24;
    while (this.t >= 1) {
      this.t -= 1;
      this._day++;
      this.onDayChange?.(this._day);
    }
    this.ambient = this.tint(this.sampleAmbient(this.hour));
    const next = this.phaseFor(this.hour);
    if (next !== this.phase) {
      this.phase = next;
      this.onPhaseChange?.(next, this.t);
    }
    if (this.active) this.applyAmbient();
  }

  /**
   * Restore a persisted clock (day + hour) without firing callbacks — used on
   * load so a saved game resumes at the exact day and time it was saved at.
   */
  setTime(hour: number, day?: number): void {
    const h = ((hour % 24) + 24) % 24;
    this.t = h / 24;
    if (day !== undefined && Number.isFinite(day) && day >= 1) this._day = Math.floor(day);
    this.ambient = this.tint(this.sampleAmbient(this.hour));
    this.phase = this.phaseFor(this.hour);
    if (this.active) this.applyAmbient();
  }

  /** Current hour of day as a float (0 ≤ hour < 24). For the HUD clock. */
  get hour(): number {
    return this.t * 24;
  }

  /** Current in-game day count (1-based). For the HUD + persistence. */
  get dayCount(): number {
    return this._day;
  }

  /** Current time-of-day, 0..1 (0 = midnight, 0.5 = noon). Schedules + HUD. */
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

  /** Current ambient color as a 0xRRGGBB number (HUD/debug reads). */
  get ambientHex(): number {
    const [r, g, b] = this.ambient;
    return (Math.round(r * 255) << 16) | (Math.round(g * 255) << 8) | Math.round(b * 255);
  }

  /**
   * Piecewise-linear interpolation across the ambient keyframe curve. Hours
   * are normalized into [5, 29) — i.e. "this morning through tomorrow's dawn"
   * — so the midnight-crossing night segment interpolates without a seam.
   */
  private sampleAmbient(hour: number): [number, number, number] {
    let h = ((hour % 24) + 24) % 24;
    if (h < 5) h += 24; // wrap deep-night hours into the previous day's tail
    const frames = AMBIENT_KEYFRAMES;
    let a = frames[0];
    let b = frames[frames.length - 1];
    for (let i = 0; i < frames.length - 1; i++) {
      if (h >= frames[i].h && h <= frames[i + 1].h) {
        a = frames[i];
        b = frames[i + 1];
        break;
      }
    }
    const span = b.h - a.h || 1;
    const k = (h - a.h) / span;
    return [
      a.rgb[0] + (b.rgb[0] - a.rgb[0]) * k,
      a.rgb[1] + (b.rgb[1] - a.rgb[1]) * k,
      a.rgb[2] + (b.rgb[2] - a.rgb[2]) * k,
    ];
  }

  /**
   * Map the 24-hour clock to a named phase. The user-facing split is exactly
   * day 06:00–18:00 / night 18:00–06:00; dawn and dusk are transition
   * windows carved out of the day (06:00–08:00 and 16:00–18:00).
   */
  private phaseFor(hour: number): DayPhase {
    if (hour >= 18 || hour < 6) return "night";
    if (hour < 8) return "dawn";
    if (hour < 16) return "day";
    return "dusk";
  }
}

/**
 * Format an hour float as a 24-hour `HH:MM` string (the HUD clock readout).
 * Exported so the React UI and any engine-side labels agree on one format.
 */
export function formatClockHour(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const hh = Math.floor(h);
  const mm = Math.floor((h - hh) * 60);
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}
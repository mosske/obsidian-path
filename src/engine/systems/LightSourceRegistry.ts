import * as Phaser from "phaser";

/**
 * Subtle intensity flicker for fire-like lights. Two out-of-phase sine waves
 * at different rates read as organic flame without strobing; `amplitude` is a
 * 0..1 fraction of the base intensity (0.1–0.15 is the tasteful range).
 */
export interface FlickerSpec {
  /** Fraction of base intensity the flicker swings by (0..1). */
  amplitude: number;
  /** Oscillation speed in radians/sec (higher = more agitated flame). */
  speed: number;
}

/** Declarative description of one point light. All distances/positions in px. */
export interface LightSource {
  /** World position. Ignored when `follows` is provided (entity-attached). */
  x?: number;
  y?: number;
  /** Light reach in px before falloff. */
  radius: number;
  /** Hex color (0xRRGGBB) — the tint the light blends onto lit surfaces. */
  color: number;
  /** Blend strength 0..1 (default 1). Keep low (0.2–0.4) for ambient pools. */
  intensity?: number;
  /** Falloff exponent from center (Phaser default 0.1; higher = tighter pool). */
  attenuation?: number;
  /** Optional flame flicker (torches, campfires, fire-swords). */
  flicker?: FlickerSpec;
  /**
   * Live position override for entity-attached lights (player torch, enemy
   * eyes). Returning null parks the light at its last position for one frame
   * (sprite not baked yet) instead of flickering it to the origin.
   */
  follows?: () => { x: number; y: number } | null;
}

/** Internal bookkeeping per registered source. */
interface Managed {
  source: LightSource;
  /** The live Phaser light, or null on Canvas fallback (no-op bookkeeping). */
  light: Phaser.GameObjects.PointLight | null;
  /** Per-source flicker phase offset so paired lights don't pulse in sync. */
  phase: number;
}

/**
 * Point-light registry (Lighting Phase B).
 *
 * Owns the lifecycle of every dynamic light in the world: sources are attached
 * and detached by stable keys (e.g. `player:light`, `enemy:42`, `zone:glow`),
 * so gear swaps, enemy despawns, and biome transitions never leak light
 * objects. Each frame `update()` repositions entity-following lights and
 * modulates flickering ones.
 *
 * Deliberately decoupled from what *decides* lights exist: the scene wires
 * equipment-derived player light, CombatSystem despawn hooks fire detachments,
 * and biome changes re-tint the Veil zone glow. This module only manages.
 *
 * Graceful degradation: point lights only render through the WebGL Light2D
 * pipeline. Constructed with `active: false` (Canvas renderer), the registry
 * keeps bookkeeping only — no light objects are created, `update()` is free,
 * and nothing crashes.
 */
export class LightSourceRegistry {
  private readonly scene: Phaser.Scene;
  private readonly active: boolean;
  private readonly managed = new Map<string, Managed>();

  /** Accumulated seconds for flicker math (monotonic, wraps harmlessly). */
  private elapsed = 0;

  /**
   * Optional light-occlusion hook (Lighting Phase C): given a source key and
   * its live position/radius, return a 0..1 intensity scale — 1 when fully
   * visible, lower when walls/doors block it. Set by the scene once an
   * OcclusionSystem exists; while unset every light renders unoccluded.
   */
  private occlusionScale:
    | ((key: string, x: number, y: number, radius: number) => number)
    | null = null;

  constructor(scene: Phaser.Scene, active: boolean) {
    this.scene = scene;
    this.active = active;
  }

  /** Install the occlusion hook (Phase C). Pass null to disable. */
  setOcclusionScale(
    scale: ((key: string, x: number, y: number, radius: number) => number) | null,
  ): void {
    this.occlusionScale = scale;
  }

  /** True only when point lights actually render this session (WebGL). */
  get isActive(): boolean {
    return this.active;
  }

  /** Number of currently registered sources (for debug/HUD reads). */
  get count(): number {
    return this.managed.size;
  }

  /**
   * Register (or replace) a light under `key`. Re-attaching the same key
   * cleanly replaces the old light — the safe call for gear swaps and
   * biome-change re-tints. No-op light creation on Canvas fallback.
   */
  attach(key: string, source: LightSource): void {
    this.detach(key);
    let light: Phaser.GameObjects.PointLight | null = null;
    if (this.active) {
      light = this.scene.lights.addPointLight(
        source.x ?? 0,
        source.y ?? 0,
        source.color,
        source.radius,
        source.intensity ?? 1,
        source.attenuation ?? 0.1,
      );
    }
    // Phase offset derived from the key keeps flickers uncorrelated without
    // storing random state that would differ across attach calls.
    this.managed.set(key, { source, light, phase: hashKey(key) });
  }

  /** Remove a light (and its bookkeeping). Safe to call for unknown keys. */
  detach(key: string): void {
    const entry = this.managed.get(key);
    if (!entry) return;
    entry.light?.destroy();
    this.managed.delete(key);
  }

  /** Detach every registered source (run reset / scene teardown). */
  clear(): void {
    for (const key of [...this.managed.keys()]) this.detach(key);
  }

  /**
   * Advance all lights by `deltaMs`: entity-following sources reposition to
   * their live owner, flickering sources get their intensity modulated, and —
   * when an occlusion hook is installed — every source's intensity is scaled
   * by how unoccluded it is (Phase C: a torch behind a wall reads dimmer).
   * Cheap enough to run every frame (a handful of sources at most).
   */
  update(deltaMs: number): void {
    if (this.managed.size === 0) return;
    this.elapsed += deltaMs / 1000;

    for (const [key, { source, light, phase }] of this.managed.entries()) {
      if (!light) continue; // Canvas fallback: nothing to reposition.

      // Position: live owner wins; a null follows() parks the light in place
      // (sprite mid-bake) rather than snapping it to the world origin.
      const pos = source.follows?.();
      if (pos) {
        light.x = pos.x;
        light.y = pos.y;
      }

      // Occlusion (Phase C): scale by the source's visible fraction. With no
      // hook installed (or an open world) this is always 1 — a no-op.
      const base = source.intensity ?? 1;
      let scale = 1;
      if (this.occlusionScale) {
        scale = this.occlusionScale(key, light.x, light.y, source.radius);
      }

      // Flicker: two sines at incommensurate rates + a per-source phase offset.
      const f = source.flicker;
      if (f) {
        const wobble =
          Math.sin(this.elapsed * f.speed + phase) * 0.6 +
          Math.sin(this.elapsed * f.speed * 2.7 + phase * 1.7) * 0.4;
        light.intensity = base * (1 + f.amplitude * wobble) * scale;
      } else {
        light.intensity = base * scale;
      }
    }
  }

  /**
   * Iterate every registered source with its CURRENT live position, color,
   * and base intensity — used by the Phase C debug overlay (visibility
   * polygons) and the Phase D shadow-mask veil (light cut-outs). `light` is
   * skipped for Canvas-fallback bookkeeping; `resolve()` returning a null
   * position is already handled by the stored light object.
   */
  forEachSource(
    cb: (
      key: string,
      x: number,
      y: number,
      radius: number,
      color: number,
      intensity: number,
    ) => void,
  ): void {
    for (const [key, { source, light }] of this.managed.entries()) {
      if (!light) continue; // Canvas fallback has no live light object.
      cb(key, light.x, light.y, source.radius, source.color, source.intensity ?? 1);
    }
  }
}

/**
 * Deterministic 0..2π phase from a string key — same key always flickers with
 * the same offset, so re-attaching a light doesn't visibly "jump" its flame.
 */
function hashKey(key: string): number {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0;
  return ((h >>> 0) % 1000) / 1000 * Math.PI * 2;
}

/** Options for the window-shaft preset below. */
export interface WindowShaftOptions {
  /** Warm candle/hearth light (true, default) vs cool moonlit light. */
  warm?: boolean;
  /** Light reach in px (default 90 — a shaft spills just past the sill). */
  radius?: number;
  /** Blend strength 0..1 (default 0.5 — shafts are gentle pools). */
  intensity?: number;
}

/**
 * Window light-shaft preset (Lighting Phase D). A soft, gently shimmering
 * pool placed at a window position: when towns/interiors arrive, each window
 * attaches one of these so light spills onto the ground just outside (and
 * rooms glow from within). The tiny flicker reads as candlelight catching
 * a draft. Until the interior content layer exists this is API-only — the
 * registry is shaped for it, and the shadow-mask veil renders it the moment
 * a building attaches one.
 */
export function makeWindowShaft(
  x: number,
  y: number,
  opts: WindowShaftOptions = {},
): LightSource {
  return {
    x,
    y,
    radius: opts.radius ?? 90,
    color: opts.warm === false ? 0xa8c4dc : 0xffc98a,
    intensity: opts.intensity ?? 0.5,
    flicker: { amplitude: 0.06, speed: 3.1 },
  };
}
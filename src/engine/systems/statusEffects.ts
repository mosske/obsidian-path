/**
 * Biome harshness layer (Task #1).
 *
 * Frost and Ember biomes apply escalating status effects to the player as they
 * descend deeper. The severity is a pure function of the current depth band, so
 * every floor makes the cold/heat bite harder — no per-instance state needed.
 *
 * Decoupled: it never imports Player or CombatSystem. It only ever calls
 * `Player.takeDamage()` (which already gates on i-frames) and reports a
 * transition via the provided callback so the scene can trigger entry effects.
 */

export interface HarshnessPreset {
  /** Base tick interval (ms) — lower is harsher. */
  tickMs: number;
  /** Damage per tick at band 0, scaled up by depth band in `tick()`. */
  damagePerTick: number;
  /** Status label shown to the player for feedback. */
  statusName: string;
}

const PRESETS: Record<string, HarshnessPreset> = {
  frost: { tickMs: 1400, damagePerTick: 2, statusName: "Frostbite" },
  ember: { tickMs: 1600, damagePerTick: 3, statusName: "Heatstroke" },
};

/**
 * Resolve the harshness preset for a biome at a given depth band.
 * Returns null for biomes that are not harsh (obsidian/neutral).
 */
export function harshnessForBiome(biomeKey: string | null, band: number): HarshnessPreset | null {
  if (!biomeKey || !PRESETS[biomeKey]) return null;
  const base = PRESETS[biomeKey];
  // Deeper bands -> faster ticks + more damage. Band 0 is the baseline.
  const bandScale = 1 + Math.min(band, 8) * 0.25;
  return { ...base, tickMs: base.tickMs / bandScale, damagePerTick: Math.round(base.damagePerTick * bandScale) };
}

/**
 * Status effect system. Owns the harshness timer and applies damage to the
 * player each tick. Decoupled from the scene via a `takeDamage` callback so it
 * can be unit-tested without Phaser.
 */
export class StatusEffectSystem {
  private activePreset: HarshnessPreset | null = null;
  /** Seconds accumulated toward the next harshness tick (frame deltas are tiny). */
  private _accum = 0;

  constructor(
    private readonly takeDamage: (amount: number) => void,
    /** Called once when the harsh biome changes (e.g. entering Frost). */
    private readonly onTransition?: (preset: HarshnessPreset | null) => void,
  ) {}

  /** Current preset name (or null if in a neutral biome / not harshed). */
  public get activeKey(): string | null {
    return this.activePreset ? this.activePreset.statusName : null;
  }

  /**
   * Tick the system once per frame with the scene delta (seconds). Frame deltas
   * are far smaller than a tick interval, so time accumulates and a tick fires
   * whenever the accumulated total crosses the interval (with the remainder
   * carried over — no dropped ticks at low frame rates).
   *
   * Tick cap (unexplained-death fix): a backgrounded tab can hand update() a
   * multi-second delta on return; without a cap, ONE frame could land dozens
   * of harshness ticks at once — a burst of chip damage that reads as a phantom
   * death. At most MAX_TICKS_PER_FRAME land; overflow time is dropped (the
   * player was off-screen through it anyway) and the accumulator resets so the
   * next tick starts clean.
   */
  update(delta: number): void {
    if (!this.activePreset) return; // neutral biome — nothing to do

    this._accum += delta;
    const interval = this.activePreset.tickMs / 1000; // seconds
    const MAX_TICKS_PER_FRAME = 2;
    let ticks = 0;
    while (this._accum >= interval && ticks < MAX_TICKS_PER_FRAME) {
      this._accum -= interval;
      ticks++;
      this.takeDamage(this.activePreset.damagePerTick);
    }
    if (this._accum >= interval) this._accum = 0; // drop the burst remainder
  }

  /**
   * Called by the scene when the player crosses into a new biome (or when the
   * depth band shifts). Recomputes the preset; fires onTransition only when the
   * harshness SOURCE changes (entering/leaving Frost/Ember), while severity
   * within the same biome updates silently as you descend.
   */
  public onBiomeChange(biomeKey: string | null, band: number): void {
    const preset = harshnessForBiome(biomeKey, band);
    const prev = this.activePreset;
    if (preset && prev && prev.statusName === preset.statusName) {
      // Same harshness source — refresh severity (deeper bands bite harder)
      // without re-firing the entry flourish.
      if (prev.tickMs === preset.tickMs && prev.damagePerTick === preset.damagePerTick) return;
      this.activePreset = preset;
      return;
    }
    this.activePreset = preset;
    this._accum = 0; // fresh biome — start the tick clock clean
    this.onTransition?.(preset);
  }
}

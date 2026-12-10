/**
 * Primal Wardens — boss-encounter driver (Task #2).
 *
 * The five major bosses that seal the Obsidian Fragments, one per Veil biome. A
 * Warden awakens when the player descends to its threshold depth band inside its
 * biome; defeating it claims the fragment and lets the next band open up.
 *
 * This is intentionally decoupled: the scene owns the actual boss spawn (see Boss),
 * while this manager only tracks which wardens have awakened and fires a callback
 * when a biome's depth threshold is reached — so escalation stays testable in
 * isolation without a live Phaser scene.
 */

/** A Primal Warden guarding an Obsidian Fragment within one Veil biome. */
export interface PrimalWardenDef {
  /** Biome this Warden guards (obsidian / ember / frost). */
  biome: string;
  /** The Obsidian Fragment it seals — collected by defeating the Warden. */
  fragmentKey: string;
  /** Flavor name shown to the player when the Warden awakens. */
  name: string;
  /** Depth band at which this Warden awakens within its biome (0 = floor 0). */
  thresholdBand: number;
}

/** The Primal Wardens, one per Veil biome, each guarding an Obsidian Fragment. */
export const PRIMAL_WARDENS: readonly PrimalWardenDef[] = [
  { biome: "obsidian", fragmentKey: "obsidian_fragment", name: "The Obsidian Warden", thresholdBand: 0 },
  { biome: "ember", fragmentKey: "ember_fragment", name: "Ember Warden", thresholdBand: 2 },
  { biome: "frost", fragmentKey: "frost_fragment", name: "Frostreach Warden", thresholdBand: 3 },
];

/**
 * Decoupled boss-encounter driver. Tracks which wardens have awakened and fires a
 * callback when a biome's depth threshold is reached — the scene turns that into a
 * Boss spawn. A Warden never re-awakens once claimed, so fragments stay one-shot.
 */
export class WardenManager {
  private readonly wardens: readonly PrimalWardenDef[];
  /** Biome currently being tracked for its warden (null before the first transition). */
  private activeBiome: string | null = null;
  /** Fragments already awakened — a Warden never re-awakens once defeated. */
  private readonly awakened: Set<string> = new Set();

  constructor(wardens: readonly PrimalWardenDef[] = PRIMAL_WARDENS) {
    this.wardens = wardens;
  }

  /** The Warden guarding `biomeKey`, if any. */
  public wardenFor(biomeKey: string | null): PrimalWardenDef | undefined {
    return this.wardens.find((w) => w.biome === biomeKey);
  }

  /** How many Obsidian Fragments have been claimed so far (0..wardens.length). */
  public fragmentsClaimed(): number {
    return this.awakened.size;
  }

  /**
   * Called each floor transition / depth check with the current biome + band.
   * Awakens the guarding Warden once its threshold band is reached and it hasn't
   * already been claimed — firing `onAwaken` for the scene to spawn the encounter.
   */
  public onDepthReached(biomeKey: string | null, band: number): void {
    const w = this.wardenFor(biomeKey);
    if (!w) return;
    // Track the biome so a deeper descent within it re-checks its threshold.
    this.activeBiome = biomeKey ?? null;
    if (band >= w.thresholdBand && !this.awakened.has(w.fragmentKey)) {
      this.awakened.add(w.fragmentKey);
      this.onAwaken?.(w);
    }
  }

  /** Scene-owned callback fired once per Warden when it awakens. */
  public setOnAwaken(cb: ((warden: PrimalWardenDef) => void) | undefined): void {
    this.onAwaken = cb;
  }

  private onAwaken?: (warden: PrimalWardenDef) => void;
}

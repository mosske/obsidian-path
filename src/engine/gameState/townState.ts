/**
 * Town run-state (overhaul M3, §2g) — the starting town's tile + name as a
 * tiny, phaser-free singleton.
 *
 * The town is chosen once per new world (a random buildable tile + a random
 * curated name) and persists across scene restarts and saves. It lives here
 * — rather than in the GameManager hub — so dependency-light React code
 * (the Title Screen's New Game flow) can reset it without importing the
 * engine (and phaser) into the SSR graph. The game scene owns building the
 * actual Site objects from this state.
 */

import { pickTownTile, TOWN_NAMES } from "../world/sites";

/** Serializable town state (what a save payload carries). */
export interface TownSnapshot {
  tx: number;
  tz: number;
  name: string;
}

class TownStateStore {
  /** Tile of the starting town's center, or null until a world is created. */
  public townTile: { tx: number; tz: number } | null = null;
  /** Display name of the starting town (null until created). */
  public townName: string | null = null;

  /** Serializable snapshot (undefined before a world exists). */
  public snapshot(): TownSnapshot | undefined {
    if (!this.townTile || !this.townName) return undefined;
    return { tx: this.townTile.tx, tz: this.townTile.tz, name: this.townName };
  }

  /**
   * The run's town, choosing a fresh random one on first call (new world).
   * Returns the tile + name so callers can build the site list.
   */
  public ensureTown(): TownSnapshot {
    if (!this.townTile || !this.townName) {
      this.townTile = pickTownTile();
      this.townName = TOWN_NAMES[Math.floor(Math.random() * TOWN_NAMES.length)];
    }
    return { tx: this.townTile.tx, tz: this.townTile.tz, name: this.townName };
  }

  /** Overwrite the town state (a save restore carries its own town). */
  public setTown(tile: { tx: number; tz: number }, name: string): void {
    this.townTile = { tx: Math.floor(tile.tx), tz: Math.floor(tile.tz) };
    this.townName = name;
  }

  /** Clear the town state — the next ensureTown() re-rolls (New Game flow). */
  public resetTown(): void {
    this.townTile = null;
    this.townName = null;
  }
}

/** Process-wide singleton (no phaser, no scene — pure state). */
let store = new TownStateStore();
export function getTownState(): TownStateStore {
  return store;
}
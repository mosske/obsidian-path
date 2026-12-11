/** localStorage-backed persistence for run progress across multiple save slots. */

import type { BuildReader } from "../gameState/buildSnapshot";
import type { CombatSystem } from "../combat/combatSystem";
import { captureBuild } from "../gameState/buildSnapshot";

/** A fully-serialized player build snapshot, persisted alongside a run record. */
export interface BuildSnapshot {
  /** Weapon rarity tier (common / uncommon / rare / epic) at end of run. */
  weaponRarity: string;
  /** Active equipment slots (weapon + armor flavor keys). */
  equipped: Record<string, string>;
  /** Consumable inventory contents (flavor key -> remaining count). */
  consumables: Record<string, number>;
  /** Depth band reached at end of run. */
  depthBand: number;
}

/** Per-run record written to a slot when that run ends (on death / reset). */
export interface RunRecord {
  /** Floor reached at the end of the run. */
  floor: number;
  /** Enemies destroyed during the run. */
  kills: number;
  /** Total deaths this run contributed to lifetime stats. */
  runsCompleted: number;
  /** Best floor reached in any single run (lifetime high). */
  deepestFloor: number;
  /** Serialized build snapshot captured on every floor transition. */
  build?: BuildSnapshot;
  /** When the slot was last written. */
  timestamp: string;
}

/** Named save slots (indexed by "1", "2", ...). */
export const SAVE_SLOTS = ["1", "2", "3"] as const;

/** The persisted world clock: exact in-game day + hour at save time. */
export interface WorldClock {
  /** 1-based in-game day count. */
  day: number;
  /** Hour of day as a float (0 ≤ hour < 24) — minutes survive the round-trip. */
  hour: number;
}

/** Multi-slot save shape. version bumps whenever the schema changes. */
export interface SaveData {
  version: number;
  /** slot id -> run record. */
  slots: Record<string, RunRecord>;
  /** The slot shown by default in the HUD / menus. */
  defaultSlot: string;
  /** Lifetime total deaths across every run in every slot. */
  runsCompleted: number;
  /** Best floor reached (lifetime high) across every slot. */
  deepestFloor: number;
  /**
   * World clock snapshot (day + hour) — saved games restore the exact day
   * and time they were saved at. Optional so legacy saves (v2 and older)
   * load cleanly and simply start at the default morning hour.
   */
  time?: WorldClock;
  /** When the save was last written. */
  timestamp: string;
}

const SAVE_VERSION = 3;

/** Validate/normalize a possibly-missing persisted clock into a WorldClock. */
function normalizeClock(raw: unknown): WorldClock | undefined {
  const c = raw as Partial<WorldClock> | undefined;
  if (!c || typeof c !== "object") return undefined;
  const day = Number(c.day);
  const hour = Number(c.hour);
  if (!Number.isFinite(day) || day < 1) return undefined;
  if (!Number.isFinite(hour)) return undefined;
  return { day: Math.floor(day), hour: ((hour % 24) + 24) % 24 };
}

/** Migrate a legacy single-slot save into the multi-slot schema if needed. */
function migrate(raw: unknown): SaveData {
  const legacy = raw as Partial<SaveData> & { runsCompleted?: number; deepestFloor?: number };
  const slot1: RunRecord = {
    floor: legacy.deepestFloor ?? 0,
    kills: 0,
    runsCompleted: legacy.runsCompleted ?? 0,
    deepestFloor: legacy.deepestFloor ?? 0,
    timestamp: new Date(0).toISOString(),
  };
  return {
    version: SAVE_VERSION,
    slots: { "1": slot1 },
    defaultSlot: "1",
    runsCompleted: legacy.runsCompleted ?? 0,
    deepestFloor: legacy.deepestFloor ?? 0,
    timestamp: new Date(0).toISOString(),
  };
}

export class SaveManager {
  private static readonly KEY = "obsidian-path.save.v2";

  /** Load the persisted save (migrating from v1 if needed), or null. */
  static load(): SaveData | null {
    if (typeof window === "undefined") return null;
    try {
      const raw = window.localStorage.getItem(SaveManager.KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<SaveData>;
      if (!parsed || typeof parsed !== "object") return null;
      // Current multi-slot schema: `slots` is a slot-id -> record map.
      if (parsed.slots && typeof parsed.slots === "object" && !Array.isArray(parsed.slots)) {
        return {
          version: SAVE_VERSION,
          slots: parsed.slots as Record<string, RunRecord>,
          defaultSlot: parsed.defaultSlot ?? SAVE_SLOTS[0],
          runsCompleted: parsed.runsCompleted ?? 0,
          deepestFloor: parsed.deepestFloor ?? 0,
          // Legacy saves (v2) simply lack `time` — they start at the default
          // morning hour; v3+ restores the exact saved day + hour.
          time: normalizeClock(parsed.time),
          timestamp: parsed.timestamp ?? new Date(0).toISOString(),
        };
      }
      // Legacy single-slot save — migrate it so old progress still opens.
      return migrate(parsed);
    } catch {
      return null;
    }
  }

  /** Persist a run record into the given slot, merging with existing meta. */
  static saveRun(slotId: string, run: Partial<RunRecord>): void {
    if (typeof window === "undefined") return;
    const data = SaveManager.load() ?? migrate({});
    const prev = data.slots[slotId];
    // Write INTO the slot (not the save's top level) so the multi-slot shape
    // stays intact; unspecified fields fall back to the slot's previous values.
    data.slots[slotId] = {
      floor: run.floor ?? prev?.floor ?? 0,
      kills: run.kills ?? prev?.kills ?? 0,
      runsCompleted: run.runsCompleted ?? prev?.runsCompleted ?? 0,
      deepestFloor: run.deepestFloor ?? prev?.deepestFloor ?? 0,
      // Keep the last captured build unless this write supersedes it.
      build: run.build ?? prev?.build,
      timestamp: run.timestamp ?? new Date().toISOString(),
    };
    // Keep lifetime aggregates in sync (max across every slot).
    data.runsCompleted = Math.max(...Object.values(data.slots).map((r) => r.runsCompleted ?? 0));
    data.deepestFloor = Math.max(...Object.values(data.slots).map((r) => r.deepestFloor ?? 0));
    data.timestamp = new Date().toISOString();
    try {
      window.localStorage.setItem(SaveManager.KEY, JSON.stringify(data));
    } catch {
      /* storage full or blocked — non-fatal */
    }
  }

  /** Read every slot's run record (for HUD inspection / menus). */
  static loadRuns(): Record<string, RunRecord> {
    const data = SaveManager.load();
    return data?.slots ?? {};
  }

  /**
   * Persist the world clock (exact day + hour) so a saved game restores the
   * time of day it was saved at. Cheap merge-write: slots and lifetime stats
   * are loaded first and written back untouched. Called by the scene on every
   * phase change, periodically during play, and after every rest.
   */
  static saveClock(clock: WorldClock): void {
    if (typeof window === "undefined") return;
    const data = SaveManager.load() ?? migrate({});
    data.time = normalizeClock(clock);
    data.timestamp = new Date().toISOString();
    try {
      window.localStorage.setItem(SaveManager.KEY, JSON.stringify(data));
    } catch {
      /* storage full or blocked — non-fatal */
    }
  }

  /** The persisted world clock, or null when no save exists yet. */
  static loadClock(): WorldClock | null {
    return SaveManager.load()?.time ?? null;
  }

  /** Remove a single slot (or the whole save if none given). */
  static clearSlot(slotId?: string): void {
    if (typeof window === "undefined") return;
    const next = SaveManager.load() ?? migrate({});
    if (slotId) delete next.slots[slotId];
    else next.slots = {};
    try {
      window.localStorage.setItem(SaveManager.KEY, JSON.stringify(next));
    } catch {
      /* storage full or blocked — non-fatal */
    }
  }
}

/** Build a serializable BuildSnapshot from the run's inventory + current depth band. */

/** Snapshot this run's build (weapon rarity, equipment, consumables) at end of run. */
export function buildBuildSnapshot(inv: BuildReader, combat: CombatSystem): BuildSnapshot {
  return captureBuild(inv, combat.depthBand);
}

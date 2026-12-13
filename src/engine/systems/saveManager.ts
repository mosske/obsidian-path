/** localStorage-backed persistence for run progress across multiple save slots. */

import type { BuildReader } from "../gameState/buildSnapshot";
import type { CombatSystem } from "../combat/combatSystem";
import { captureBuild } from "../gameState/buildSnapshot";
import type { CharacterPayload } from "../gameState/character";
import type { InventoryPayload } from "../gameState/inventory";
import type { QuestPayload, QuestRegistryPayload } from "../gameState/quests";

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

// ---------------------------------------------------------------------------
// Named save slots (overhaul M2) — the Title Screen / Save-Load-Game system.
//
// This is a SEPARATE, additive layer on top of the legacy slot records above:
// a free-form list of NAMED saves, each embedding a full, restorable run state
// plus a downscaled thumbnail. The legacy `obsidian-path.save.v2` key (the HUD
// slot switcher + death record) is left untouched so nothing regresses.
// ---------------------------------------------------------------------------

/** Schema version for the named-save store; bump on shape changes. */
const SAVES_VERSION = 1;

/**
 * The complete, restorable state of a saved run. Pure data — every field is
 * JSON-serializable so a save slot round-trips cleanly and can be exported /
 * imported wholesale in a future milestone.
 */
export interface SavePayload {
  version: number;
  /** Character progression (stats/XP/gold/appearance/role/spells/recipes). */
  character: CharacterPayload;
  /** Owned items + equipped paper-doll slots. */
  inventory: InventoryPayload;
  /** Roguelite depth reached in the run. */
  floor: number;
  /** Enemies destroyed across the run. */
  kills: number;
  /** Vitality at save time. */
  vitality: number;
  maxVitality: number;
  /** World position the player stood at (terrain is deterministic, so this re-seats exactly). */
  x: number;
  y: number;
  /** Exact world clock (day + hour) so the time of day is restored. */
  clock: WorldClock;
  /**
   * Starting-town site state (overhaul M3, §2g): the town's center tile +
   * name, so a load restores the same town. Optional — saves from before M3
   * simply keep whatever town the current world had.
   */
  site?: { tx: number; tz: number; name: string };
  /**
   * Active quest slot (overhaul M3b, §2g): the single quest's id/progress/
   * completion. Optional — saves from before M3b simply restore no quest.
   * Superseded by `questRegistry` (Part A, §2i A4) when both are present.
   */
  quest?: QuestPayload;
  /**
   * Quest registry (Part A, §2i A4): the full journal state (tracked +
   * completed entries, active id). Additive optional field — when present it
   * wins over the legacy `quest` slot; saves from before A4 simply carry the
   * legacy field (or neither).
   */
  questRegistry?: QuestRegistryPayload;
  /**
   * World seed (Part B, §2i B1): the seed this run's world was generated
   * from. Restoring a save re-keys every noise field to it BEFORE anything
   * rebuilds, so the loaded run lands on the exact world it was saved in.
   * Optional — pre-B1 saves (no field) fall back to the historical default
   * world, which is what they were generated under.
   */
  worldSeed?: string;
}

/** One named save slot record. */
export interface SaveSlotRecord {
  /** Stable unique id (survives renames/overwrites). */
  id: string;
  /** Player-chosen save name. */
  name: string;
  /** ISO timestamp the save was first created. */
  createdAt: string;
  /** ISO timestamp of the latest write (drives newest-first sorting). */
  updatedAt: string;
  /** Downscaled canvas snapshot as a data URL (null when capture fails). */
  thumbnail: string | null;
  /** The restorable run state. */
  data: SavePayload;
}

/** The persisted named-save store shape. */
interface SaveStoreData {
  version: number;
  /** Ordered list of save records (newest-first is enforced on read). */
  saves: SaveSlotRecord[];
}

/** Generate a reasonably-unique save id without requiring crypto.randomUUID. */
function makeSaveId(): string {
  return `save_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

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

  // -----------------------------------------------------------------------
  // Named save slots (overhaul M2) — Title Screen / Save-Load-Game system.
  // -----------------------------------------------------------------------

  private static readonly SAVES_KEY = "obsidian-path.saves.v1";

  /** Read the named-save store (never throws; returns an empty store). */
  private static readStore(): SaveStoreData {
    if (typeof window === "undefined") return { version: SAVES_VERSION, saves: [] };
    try {
      const raw = window.localStorage.getItem(SaveManager.SAVES_KEY);
      if (!raw) return { version: SAVES_VERSION, saves: [] };
      const parsed = JSON.parse(raw) as Partial<SaveStoreData>;
      const saves = Array.isArray(parsed?.saves) ? (parsed.saves as SaveSlotRecord[]) : [];
      return { version: SAVES_VERSION, saves };
    } catch {
      return { version: SAVES_VERSION, saves: [] };
    }
  }

  /** Write the named-save store (never throws). */
  private static writeStore(store: SaveStoreData): void {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(SaveManager.SAVES_KEY, JSON.stringify(store));
    } catch {
      /* storage full or blocked — non-fatal */
    }
  }

  /**
   * Every named save, sorted newest-first (latest `updatedAt` at the top) —
   * the ordering the Save and Load screens both render in.
   */
  static listSaves(): SaveSlotRecord[] {
    return SaveManager.readStore()
      .saves.slice()
      .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  }

  /** A single named save by id, or null. */
  static getSave(id: string): SaveSlotRecord | null {
    return SaveManager.readStore().saves.find((s) => s.id === id) ?? null;
  }

  /**
   * Create a NEW named save. Returns the stored record, or null when the
   * character/inventory payloads are missing (defensive).
   */
  static createSave(name: string, data: SavePayload, thumbnail: string | null): SaveSlotRecord | null {
    if (!data || !data.character) return null;
    const store = SaveManager.readStore();
    const now = new Date().toISOString();
    const record: SaveSlotRecord = {
      id: makeSaveId(),
      name: name.trim() || "Untitled",
      createdAt: now,
      updatedAt: now,
      thumbnail,
      data,
    };
    store.saves.push(record);
    SaveManager.writeStore(store);
    return record;
  }

  /**
   * Overwrite an existing named save in place (same id, refreshed timestamp +
   * thumbnail + payload). Returns the updated record, or null if the id is
   * unknown. This is the "select an existing save to overwrite it" path.
   */
  static overwriteSave(id: string, data: SavePayload, thumbnail: string | null): SaveSlotRecord | null {
    if (!data || !data.character) return null;
    const store = SaveManager.readStore();
    const rec = store.saves.find((s) => s.id === id);
    if (!rec) return null;
    rec.data = data;
    rec.thumbnail = thumbnail;
    rec.updatedAt = new Date().toISOString();
    SaveManager.writeStore(store);
    return rec;
  }

  /** Delete a named save by id. Returns whether anything was removed. */
  static deleteSave(id: string): boolean {
    const store = SaveManager.readStore();
    const before = store.saves.length;
    store.saves = store.saves.filter((s) => s.id !== id);
    if (store.saves.length === before) return false;
    SaveManager.writeStore(store);
    return true;
  }
}

/** Build a serializable BuildSnapshot from the run's inventory + current depth band. */

/** Snapshot this run's build (weapon rarity, equipment, consumables) at end of run. */
export function buildBuildSnapshot(inv: BuildReader, combat: CombatSystem): BuildSnapshot {
  return captureBuild(inv, combat.depthBand);
}

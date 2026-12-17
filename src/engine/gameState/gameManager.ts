import * as Phaser from "phaser";
import { Player } from "../entities/player";
import { CombatSystem } from "../combat/combatSystem";
import { SaveManager, SAVE_SLOTS, RunRecord, buildBuildSnapshot } from "../systems/saveManager";
import type { BuildReader } from "../gameState/buildSnapshot";

/** Lightweight, serializable snapshot of game state for the React HUD. */
export interface HudSnapshot {
  /** Current vitality points (0 = dead). */
  vitality: number;
  /** Maximum vitality points. */
  maxVitality: number;
  /** Enemies currently alive — feeds the Threats stat. */
  threats: number;
  /** Floor reached in the current run (roguelite depth counter). */
  floor: number;
  /** Enemies destroyed across the current run. */
  kills: number;
  /** In-game day count (1-based) — the classic RPG day counter. */
  day: number;
  /** Hour of day as a float (0 ≤ hour < 24) — feeds the HUD clock readout. */
  hour: number;
  /** Current day phase ("dawn" | "day" | "dusk" | "night"). */
  phase: string;
  /**
   * Turn-loop state (overhaul M1): "player" = your move, "resolving" = your
   * action is animating, "enemies" = the pack is acting, "dead" = run over.
   */
  turn: string;
  /**
   * Active biome-harshness status label ("Frostbite" | "Heatstroke" | null) —
   * the HUD badge that makes tick damage a VISIBLE damage source (set by the
   * scene when a harsh biome is entered/left, cleared on run reset).
   */
  harshness: string | null;
}

interface RespawnResult {
  x: number;
  y: number;
}

/** Default active save slot (the legacy single-slot fallback). */
export const DEFAULT_ACTIVE_SLOT = "1";

/**
 * Game orchestrator and state hub.
 *
 * Owns the Player and CombatSystem, runs their per-frame update, drives the
 * death -> descend-deeper -> respawn reset loop, persists each run to a save
 * slot on death, and exposes a lightweight snapshot for the React HUD. The scene
 * supplies an `onRespawn` callback so it can pick a fresh position within its own
 * viewport; everything else lives here so the loop is testable in isolation.
 */
export class GameManager {
  /** The slot the current run persists to — switchable via setActiveSlot(). */
  public activeSlot = DEFAULT_ACTIVE_SLOT;

  private player!: Player;
  private combat!: CombatSystem;
  /** Scene-provided callback returning where to respawn (knows the viewport). */
  private onRespawn?: () => RespawnResult | undefined;
  /** The run's inventory reader, used to snapshot the build into each record. */
  private inv?: BuildReader;

  /** Floor reached in the current run. */
  public floor = 0;
  /** Lifetime total deaths across every run (persisted into each slot). */
  private lifetimeDeaths = 0;
  /** Guards against re-entering death handling for a single death event. */
  private _wasAlive = true;
  /**
   * World clock state — the scene (LightingSystem) is the source of truth and
   * pushes day/hour/phase here every frame; snapshot() reads it for the HUD.
   * Defaults to Day 1, 09:00 so the HUD renders sanely before the scene binds.
   */
  private clock: { day: number; hour: number; phase: string } = {
    day: 1,
    hour: 9,
    phase: "day",
  };
  /** Turn-loop state, pushed here by the scene's TurnDirector for the HUD. */
  private turn = "player";
  /** Active harshness status label, pushed here by the scene for the HUD badge. */
  private harshness: string | null = null;

  get isGameOver(): boolean {
    return !this.player.isAlive;
  }

  get ready(): boolean {
    return !!this.player && !!this.combat;
  }

  /** Wire the systems together and register the scene's respawn callback. */
  bind(
    player: Player,
    combat: CombatSystem,
    onRespawn: () => RespawnResult | undefined,
    inv?: BuildReader,
  ): void {
    this.player = player;
    this.combat = combat;
    this.onRespawn = onRespawn;
    // The run's inventory reader (structural — the scene passes its InventoryStore).
    // Used to snapshot the build into each persisted run record.
    this.inv = inv;
  }

  /** Advance combat each frame and handle the transition into death. */
  update(dt: number): void {
    // Keep the CombatSystem's floor in sync with the run's depth.
    this.combat.floor = this.floor;
    this.combat.update(dt);

    if (!this.player.isAlive && this._wasAlive) {
      this._wasAlive = false;
      this.recordDeath();
    }
  }

  /** Persist the current run, then descend deeper and clear the old pack. */
  recordDeath(): void {
    const prevBest = SaveManager.loadRuns()[this.activeSlot]?.deepestFloor ?? 0;
    const record: RunRecord = {
      floor: this.floor,
      kills: this.combat.getKills(),
      runsCompleted: ++this.lifetimeDeaths,
      deepestFloor: Math.max(this.floor, prevBest),
      // Snapshot the build (weapon rarity, equipment, consumables) + depth band at
      // end of run. Captured before clear() so it reflects this floor's contents.
      build: this.inv && this.combat ? buildBuildSnapshot(this.inv, this.combat) : undefined,
      timestamp: new Date().toISOString(),
    };
    SaveManager.saveRun(this.activeSlot, record);

    // Descend deeper and clear the old pack before re-spawning.
    this.floor++;
    this.combat.clear();
    if (this.player.isAlive) this.player.isAlive = false;
  }

  /** Switch the active save slot (HUD "Slot Switch"). Rejects unknown slots. */
  public setActiveSlot(slot: string): void {
    // SAVE_SLOTS is a `as const` union, so validate against a widened literal set.
    if (!["1", "2", "3"].includes(slot)) return;
    this.activeSlot = slot;
  }

  /** The active save slot id for the running game. */
  public getActiveSlot(): string {
    return this.activeSlot;
  }

  /** All persisted slots (for the HUD switcher). */
  public loadRuns(): Record<string, RunRecord> {
    return SaveManager.loadRuns();
  }

  /** Respawn a fresh player at a new position with a new pack of enemies. */
  async respawn(): Promise<void> {
    const pos = await this.onRespawn?.();
    if (pos) this.player.moveTo(pos.x, pos.y);
    // Fresh run: restore full vitality and mark alive before re-spawning.
    this.player.currentVitality = this.player.maxVitality;
    this.player.isAlive = true;
    // Re-arm the death-transition guard: without this it stays false after
    // the first death, so subsequent deaths would never be recorded (no run
    // persistence, no floor advance).
    this._wasAlive = true;
    await this.combat.spawnNearPlayer();
  }

  /**
   * Wipe all run-scoped singleton state for a brand-new New Game (mobile
   * hotfix): floor, lifetime deaths, the death-transition guard, the turn
   * phase, and the HUD clock defaults. The Player and CombatSystem are
   * recreated fresh by the scene on every boot, so nothing else needs
   * touching. The scene's create() calls this whenever it boots WITHOUT a
   * pending load — i.e. New Game can never inherit stale Day 2 / Floor 3
   * state from a previous session.
   */
  public resetRunState(): void {
    this.floor = 0;
    this.lifetimeDeaths = 0;
    this._wasAlive = true;
    this.turn = "player";
    this.clock = { day: 1, hour: 9, phase: "day" };
    this.harshness = null;
  }

  /** Persist the current run immediately (a checkpoint) without descending deeper. */
  public saveRun(slot: string = this.activeSlot): void {
    const record: RunRecord = {
      floor: this.floor,
      kills: this.combat.getKills(),
      runsCompleted: this.lifetimeDeaths,
      deepestFloor: Math.max(this.floor, SaveManager.loadRuns()[slot]?.deepestFloor ?? 0),
      timestamp: new Date().toISOString(),
    };
    SaveManager.saveRun(slot, record);
  }

  /** The scene pushes the sky clock (LightingSystem) here each frame. */
  public setClock(day: number, hour: number, phase: string): void {
    this.clock = { day, hour, phase };
  }

  /**
   * The scene's TurnDirector pushes phase changes here for the HUD indicator.
   * The transient "resolving" phase is filtered out (the player's action is
   * mid-animation for ~150ms): the HUD keeps the previous label so the turn
   * chip reads YOUR TURN -> ENEMY TURN without flickering every beat.
   */
  public setTurn(phase: string): void {
    if (phase === "player" || phase === "enemies" || phase === "dead") {
      this.turn = phase;
    }
  }

  /**
   * The scene pushes the active biome-harshness status here (entry/exit only —
   * severity changes within the same source stay silent). Null clears the HUD
   * badge when leaving a harsh biome.
   */
  public setHarshness(status: string | null): void {
    this.harshness = status;
  }

  /** Current HUD-relevant state as a plain object. */
  snapshot(): HudSnapshot {
    return {
      vitality: this.player.currentVitality,
      maxVitality: this.player.maxVitality,
      threats: this.combat.aliveCount,
      floor: this.floor,
      kills: this.combat.getKills(),
      day: this.clock.day,
      hour: this.clock.hour,
      phase: this.clock.phase,
      turn: this.turn,
      harshness: this.harshness,
    };
  }
}

/** Process-wide singleton so the React HUD can poll live state without prop drilling. */
let game = new GameManager();
export function getInstance(): GameManager {
  return game;
}

import * as Phaser from "phaser";
import type { Scene } from "phaser";
import { Enemy, ENEMY_TYPES } from "../entities/enemy";
import { Player } from "../entities/player";
import { sampleHeight } from "../systems/noise";
import { getBiome, heightToBiome } from "../systems/biomes";
import type { EffectSystem } from "./EffectSystem";
import { DROPS, ITEMS, rollDrop } from "../items/item";
import { InventoryStore } from "../gameState/inventory";
import { CharacterStore } from "../gameState/character";

/**
 * Enemy flavor pools per biome — walking into a new band reshapes who you fight.
 * Each pool lists the flavors that can appear in that terrain, so packs mix types.
 */
const BIOME_POOL: Record<string, string[]> = {
  obsidian: ["wraith", "boar", "brute"], // mid obsidian wastes → shadowy undead, hunting boars + brutes
  ember: ["imp", "cultist"], // hot deep hollows → quick fire imps + cultists
  frost: ["frostWight", "wolf"], // cold highlands → slow ice wights + wolves
};

/** Pick a random enemy flavor from the biome pool (uniform across the pool). */
function pickEnemyKey(pool: string[]): string {
  return pool[Math.floor(Math.random() * pool.length)];
}

/**
 * Depth-band stat multipliers — escalating difficulty per Veil-reset band. Each
 * band widens as you descend so the ramp stays readable (not a straight line):
 * enemies take more hits, hit harder, move faster, strike more often, and pack
 * tighter the deeper you go. `aggression` drives the enemy's contact cooldown and
 * separation tightness at runtime.
 */
const DEPTH_BANDS = [
  { at: 0, vitality: 1.0, damage: 1.0, speed: 1.0, aggression: 1.0 },
  { at: 2, vitality: 1.45, damage: 1.35, speed: 1.12, aggression: 1.25 },
  { at: 4, vitality: 1.9, damage: 1.7, speed: 1.24, aggression: 1.5 },
  { at: 6, vitality: 2.4, damage: 2.15, speed: 1.38, aggression: 1.75 },
];

/**
 * Encounter / combat system.
 *
 * Spawns enemies from the terrain directly beneath the player (noise height ->
 * biome -> enemy flavor) and runs their chase AI each frame. Enemies deal contact
 * damage to the player on a per-type cooldown; destroyed instances are removed so
 * the pack never leaks. Spawn count scales with depth for a roguelite ramp.
 */
export class CombatSystem {
  private readonly spawnRadius = 96; // px around the player where packs form
  private readonly minAlive = 2;

  /**
   * Night/hunt bias (Phase D schedule hook): the scene pushes the sky clock's
   * phase here — monsters fielded or alive at night strike harder and tighter.
   */
  private nightMult = 1;

  /** Current floor — drives how many enemies field (set by GameManager). */
  public floor = 0;

  private enemies: Enemy[] = [];
  private _kills = 0;

  /** Transient feedback shared with the player/scene (optional, set at wiring time). */
  private readonly effects?: EffectSystem;

  /** Optional kill callback (scene-owned) fired when an enemy dies. */
  public onKill?: () => void;
  /**
   * Optional level-up callback (scene-owned): fired with the number of levels
   * gained when a kill's XP pushes the character past a threshold. The scene
   * turns it into a flourish; the XP itself is already banked in CharacterStore.
   */
  public onLevelUp?: (levelsGained: number) => void;

  /**
   * Optional spawn callback (scene-owned): fired right after a fresh enemy is
   * fully initialized, before it joins the pack. The scene uses it to route
   * new foes through the Light2D pipeline so they join the lit world.
   */
  public onSpawn?: (enemy: Enemy) => void;

  /**
   * Optional despawn callback (scene-owned): fired immediately before an enemy
   * is destroyed — both when it dies and when the pack is cleared. The scene
   * uses it to detach the foe's tracked lights (glowing eyes, phase-B) so no
   * light object outlives its owner.
   */
  public onDespawn?: (enemy: Enemy) => void;

  constructor(
    private readonly scene: Scene,
    private readonly player: Player,
    effects?: EffectSystem,
    onKill?: () => void,
  ) {
    this.effects = effects;
    this.onKill = onKill;
  }

  /** Multiplier table for the current floor's depth band (escalating difficulty). */
  private depthScale(floor: number): { vitality: number; damage: number; speed: number; aggression: number } {
    let b = DEPTH_BANDS[0];
    for (const band of DEPTH_BANDS) if (floor >= band.at) b = band;
    return b;
  }

  /** Depth-band index for the current floor, exposed so decoupled systems can read it. */
  public get depthBand(): number {
    let b = DEPTH_BANDS[0];
    for (const band of DEPTH_BANDS) if (this.floor >= band.at) b = band;
    return DEPTH_BANDS.indexOf(b);
  }

  /**
   * Set the night/hunt bias for every live enemy AND every future spawn
   * (Phase D: driven by LightingSystem.onPhaseChange). 1 = neutral daylight;
   * >1 at night shortens strike cooldowns and tightens pack spacing via the
   * enemy's composed aggression.
   */
  public setNightAggression(mult: number): void {
    this.nightMult = Math.max(0.5, mult);
    for (const e of this.enemies) e.setNightFactor(this.nightMult);
  }

  /** Biome key at a world coordinate — the terrain an encounter spawns from. */
  public biomeAt(x: number, y: number): string | undefined {
    const biome = getBiome(heightToBiome(sampleHeight(x, y)));
    return biome?.key;
  }

  /** How many enemies to field this floor (capped so packs stay readable). */
  public enemyCountForFloor(): number {
    return Math.min(this.minAlive + this.floor, 6);
  }

  /** Spawn a fresh pack around the player based on the terrain beneath them. */
  async spawnNearPlayer(): Promise<void> {
    const biomeKey = this.biomeAt(this.player.x, this.player.y) ?? "obsidian";
    // Deeper floors bias toward the tougher half of each pool (roguelite ramp).
    const tough = ["brute", "cultist"];
    const key = Math.random() < 0.4 + this.floor * 0.05 ? pickEnemyKey(tough) : pickEnemyKey(BIOME_POOL[biomeKey]);
    for (let i = 0; i < this.enemyCountForFloor(); i++) {
      await this.spawnOne(key);
    }
  }

  /** Remove every live enemy (called when a run ends / before re-spawning). */
  public clear(): void {
    for (const e of this.enemies) {
      this.onDespawn?.(e);
      e.destroy();
    }
    this.enemies = [];
  }

  /**
   * Spawn `count` ambushers at the player's position (the Rest system's
   * interrupt payoff). Uses the local biome's pool — a ambush in the Veil
   * wastes fields wastes' horrors — with the same depth scaling and night
   * factor a normal spawn gets.
   */
  public async spawnAmbushers(count: number): Promise<void> {
    const biomeKey = this.biomeAt(this.player.x, this.player.y) ?? "obsidian";
    const key = pickEnemyKey(BIOME_POOL[biomeKey] ?? BIOME_POOL.obsidian);
    for (let i = 0; i < count; i++) {
      await this.spawnOne(key);
    }
  }

  /** Advance all enemies by `dt` seconds, then reap destroyed ones. */
  public update(dt: number): void {
    // Resolve a live melee swing against nearby foes first, so damage lands at
    // their current positions before they move this frame (and before the reap).
    if (this.player.isAttacking) {
      this.player.resolveMeleeHits(this.enemies);
    }

    for (const e of [...this.enemies]) e.update(dt);

    const dead = this.enemies.filter((e) => e.vitality <= 0);
    for (const e of dead) {
      // Death-burst particle scatter tinted to the foe's palette accent.
      if (this.effects) {
        const en = e as Enemy;
        const hex = "#" + en.getDeathColor().toString(16).padStart(6, "0");
        this.effects.deathBurst(en.x, en.y, 14, hex);
      }
      // Loot drop: deeper floors raise the odds so endgame brutes/cultists feel
      // rewarding. Rolls from the foe's flavor table (see DROPS), keyed by type.
      this.rollLootFor(e);
      // XP award: base XP per flavor, scaled by the current depth band so
      // deeper (tougher) foes pay more. Levels gained fire the scene flourish.
      this.awardXpFor(e);
      // Notify the scene at the moment of death — it fires a pickup flourish and,
      // if the drop was an item, plays the loot sound right there.
      this.onKill?.();
      // Detach any tracked lights (glowing eyes) before the entity goes away.
      this.onDespawn?.(e);
      e.destroy();
      this._kills++;
    }
    if (dead.length > 0) this.enemies = this.enemies.filter((e) => !dead.includes(e));
  }

  /** Number of enemies currently alive — feeds the Threats HUD stat. */
  public get aliveCount(): number {
    return this.enemies.length;
  }

  /** Total enemies destroyed across the current run. */
  public getKills(): number {
    return this._kills;
  }

  /** Spawn a fresh enemy of `enemyKey` around the player, then track it. */
  private async spawnOne(enemyKey: string): Promise<void> {
    const type = ENEMY_TYPES[enemyKey] ?? ENEMY_TYPES.wraith;
    // Escalating depth: scale this foe's stats by its floor's depth band so each
    // Veil-reset pushes you into tougher, faster, more durable enemies.
    const s = this.depthScale(this.floor);

    // Spread the new member slightly off-center so packs don't stack on one tile.
    const angle = Math.random() * Math.PI * 2;
    const dist = this.spawnRadius / 2 + (Math.random() - 0.5) * 32;
    const x = this.player.x + Math.cos(angle) * dist;
    const y = this.player.y + Math.sin(angle) * dist;

    const enemy = new Enemy(this.scene, type);
    await enemy.init({ x, y });
    enemy.setTarget(this.player);
    enemy.setPack([...this.enemies]);
    // Scale the contact damage this foe deals by its depth band.
    enemy.setOnStrike(() => this.damagePlayer(type.damage * s.damage));
    if (enemy.vitality !== type.maxVitality) {
      enemy.vitality = Math.round(type.maxVitality * s.vitality);
    }
    // Deeper floors make the same foe move faster, strike more often, and pack tighter.
    enemy.setSpeedScale(s.speed);
    enemy.setAggression(s.aggression);
    // Night bias applies at birth too — a monster spawned after dusk hunts hot.
    enemy.setNightFactor(this.nightMult);
    this.onSpawn?.(enemy);
    this.enemies.push(enemy);
  }

  /** Apply contact damage to the player (called by an enemy on a strike). */
  public damagePlayer(amount: number): void {
    this.player.takeDamage(amount);
  }

  /**
   * Bank XP for a slain enemy: the flavor's base XP scaled by the current depth
   * band's vitality multiplier (deeper floors = tougher foes = richer reward).
   * Returns the levels gained so callers can react (0 = no level-up).
   */
  private awardXpFor(enemy: Enemy): void {
    const type = ENEMY_TYPES[enemy.getFlavorKey()];
    if (!type) return;
    const band = DEPTH_BANDS[this.depthBand];
    const amount = Math.round(type.xp * band.vitality);
    const levels = CharacterStore.getInstance().addXp(amount);
    if (levels > 0) this.onLevelUp?.(levels);
  }

  /** Roll a loot drop for a killed enemy flavor and push it into inventory. */
  private rollLootFor(enemy: Enemy): void {
    const store = InventoryStore.getInstance();
    if (!store) return;
    // Depth-scaled odds: base 50%, +3% per floor, capped at 90%.
    const chance = Math.min(0.5 + this.floor * 0.03, 0.9);
    if (Math.random() > chance) return;
    const entries = DROPS[enemy.getFlavorKey()];
    if (!entries || !entries.length) return;
    // rollDrop returns string | undefined; narrow it before indexing ITEMS.
    const key = rollDrop(entries);
    if (!key) return;
    store.addItem({ ...ITEMS[key] });
  }
}

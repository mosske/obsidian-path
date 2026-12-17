import type { Scene } from "phaser";
import { Enemy, ENEMY_TYPES } from "../entities/enemy";
import { Player } from "../entities/player";
import { biomeAt as solveBiomeAt } from "../systems/biomes";
import { TILE } from "../systems/terrain";
import type { EffectSystem } from "./EffectSystem";
import { TURN_STEP_MS, ADJACENT_RADIUS_PX } from "./turnDirector";
import { DROPS, ITEMS, rollDrop } from "../items/item";
import { InventoryStore } from "../gameState/inventory";
import { CharacterStore } from "../gameState/character";

/**
 * Enemy flavor pools per biome (overhaul M1, §2g). The world is now the
 * natural 11-biome map, so encounters spawn from the terrain the player
 * stands on: natural beasts in the natural biomes, Veil-corrupted horrors in
 * the three rare unnatural pockets. An empty pool (deep water) means the
 * spawn scan looks for the nearest shore instead — water is a safe harbor.
 */
const BIOME_POOL: Record<string, string[]> = {
  water: [], // safe harbor — spawn scan falls back to the nearest shore
  beach: ["rat"],
  plains: ["rat", "boar"],
  forest: ["wolf", "boar", "rat"],
  desert: ["rat"],
  snow: ["wolf"],
  mountain: ["wolf", "boar"],
  marsh: ["rat", "wolf"],
  obsidian: ["wraith", "brute", "boar"], // Veil wastes: shadowy undead + corrupted beasts
  ember: ["imp", "cultist"], // hot hollows: quick fire imps + cultists
  frost: ["frostWight", "wolf"], // cold reach: slow ice wights + wolves
  town: [], // built ground (overhaul M3): nothing spawns inside safe sites
};

/** 8 neighbour offsets (tile steps) used to find a shore when standing in water. */
const SHORE_SCAN: ReadonlyArray<readonly [number, number]> = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];

/**
 * Deeper floors bias spawns toward the toughest flavors (roguelite ramp) —
 * applied across biomes so the Veil creeps into every encounter as you descend.
 */
const TOUGH_FLAVORS = ["brute", "cultist", "frostWight"];

/** Pick a random enemy flavor from a pool (uniform across the pool). */
function pickEnemyKey(pool: string[]): string {
  return pool[Math.floor(Math.random() * pool.length)];
}

/**
 * Depth-band stat multipliers — escalating difficulty per depth band. In the
 * turn loop `speed`/`aggression` are vestigial (one action per turn, grid
 * movement); `vitality`/`damage` still scale foes, and `damage` additionally
 * folds in the night bias at strike time.
 */
const DEPTH_BANDS = [
  { at: 0, vitality: 1.0, damage: 1.0, speed: 1.0, aggression: 1.0 },
  { at: 2, vitality: 1.45, damage: 1.35, speed: 1.12, aggression: 1.25 },
  { at: 4, vitality: 1.9, damage: 1.7, speed: 1.24, aggression: 1.5 },
  { at: 6, vitality: 2.4, damage: 2.15, speed: 1.38, aggression: 1.75 },
];

/**
 * Encounter / combat system (turn-based — overhaul M1, §2g).
 *
 * Owns the enemy pack: biome-tied spawning, depth-band scaling, night bias,
 * per-enemy turn actions (step / flee / strike — decided here, paced by the
 * scene's TurnDirector), and the death payoff (loot, XP, kill hooks). It
 * never moves or attacks on its own — the scene's turn loop is the only
 * driver, which is what eliminates the real-time dogpiles.
 */
export class CombatSystem {
  private readonly spawnRadius = 96; // px around the player where packs form
  private readonly minAlive = 2;

  /** Night/hunt bias (Phase D schedule hook): folded into strike damage. */
  private nightMult = 1;

  /** Current floor — drives pack size + depth band (set by GameManager). */
  public floor = 0;

  private enemies: Enemy[] = [];
  private _kills = 0;

  /** Transient feedback shared with the player/scene (optional, set at wiring time). */
  private readonly effects?: EffectSystem;

  /** Optional kill callback (scene-owned): fired with the slain enemy at the
   *  moment of death — the scene wires SFX + quest progress (M3b) here. */
  public onKill?: (enemy: Enemy) => void;
  /**
   * Optional level-up callback (scene-owned): fired with the number of levels
   * gained when a kill's XP pushes the character past a threshold. The scene
   * turns it into a flourish; the XP itself is already banked in CharacterStore.
   */
  public onLevelUp?: (levelsGained: number) => void;
  /** Optional spawn callback (scene-owned): fired right after a fresh enemy is fully initialized. */
  public onSpawn?: (enemy: Enemy) => void;
  /** Optional despawn callback (scene-owned): fired immediately before an enemy is destroyed. */
  public onDespawn?: (enemy: Enemy) => void;
  /**
   * Optional dummy-reset callback (scene-owned): fired when a practice dummy
   * is knocked down and creaks back up at full vitality — NO kill payoff
   * (loot/XP/quest credit) is paid for it (playtest fix).
   */
  public onDummyReset?: (enemy: Enemy) => void;

  /**
   * Optional safe-zone predicate (scene-owned, overhaul M3): when it returns
   * true for a world position, no natural encounters spawn there — the
   * tutorial glade and the starting town are safe ground.
   */
  private safeZoneCheck?: (x: number, y: number) => boolean;

  /** Register the safe-zone predicate (tutorial/town site rects). */
  public setSafeZoneCheck(fn: (x: number, y: number) => boolean): void {
    this.safeZoneCheck = fn;
  }

  /** True when the given world position sits inside a safe site (or none is wired). */
  private isSafeAt(x: number, y: number): boolean {
    return this.safeZoneCheck ? this.safeZoneCheck(x, y) : false;
  }

  constructor(
    private readonly scene: Scene,
    private readonly player: Player,
    effects?: EffectSystem,
    onKill?: (enemy: Enemy) => void,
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
   * Set the night/hunt bias for every future strike (Phase D: driven by
   * LightingSystem.onPhaseChange). 1 = neutral daylight; >1 at night makes
   * every foe's blow land harder.
   */
  public setNightAggression(mult: number): void {
    this.nightMult = Math.max(0.5, mult);
  }

  /** Biome key at a world coordinate — the terrain an encounter spawns from.
   *  Site-aware (overhaul M3): when a biome override is wired (the tutorial
   *  glade / town force their ground biome), sites win over the noise map. */
  public biomeAt(x: number, y: number): string | undefined {
    const forced = this.biomeOverride?.(x, y);
    return forced ?? solveBiomeAt(x, y);
  }

  /**
   * Optional biome override (scene-owned, overhaul M3): site ground that wins
   * over the noise biome for encounters, harshness, wardens, and glow tints.
   */
  private biomeOverride?: (x: number, y: number) => string | null;

  /** Register the site-aware biome override (SiteManager.biomeAt). */
  public setBiomeOverride(fn: (x: number, y: number) => string | null): void {
    this.biomeOverride = fn;
  }

  /**
   * Optional world-solidity predicate (scene-wired, Milestone 6): true when a
   * world position lands on an impassable tile (deep river bed, unpassable
   * peak, blocking prop, site structure). Unset = open world, everything
   * walkable (the pre-M6 behavior).
   */
  private solidityCheck?: (x: number, y: number) => boolean;

  /** Register the world-solidity predicate (the scene's cached solidity query). */
  public setSolidityCheck(fn: (x: number, y: number) => boolean): void {
    this.solidityCheck = fn;
  }

  /** True when the world position is impassable (false when no predicate is wired). */
  private isBlocked(x: number, y: number): boolean {
    return this.solidityCheck ? this.solidityCheck(x, y) : false;
  }

  /**
   * Pick a walkable cardinal step from (fromX, fromY) toward (toX, toY):
   * dominant axis first, then the other axis, then the perpendicular flanks
   * (M6 solidity detour — foes route around rivers/peaks/forests instead of
   * bumping forever). `away` flips the preferred direction (hunting flavors
   * fleeing). Returns null when every candidate is blocked — the mover is
   * boxed in by terrain and should hold position this turn.
   */
  public pickDetourStep(
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    away = false,
  ): { sx: number; sy: number } | null {
    let dx = toX - fromX;
    let dy = toY - fromY;
    if (away) {
      dx = -dx;
      dy = -dy;
    }
    if (dx === 0 && dy === 0) return null;
    const horiz = Math.abs(dx) >= Math.abs(dy);
    const sx = Math.sign(dx);
    const sy = Math.sign(dy);
    const primary = horiz ? { sx, sy: 0 } : { sx: 0, sy };
    const secondary = horiz ? { sx: 0, sy } : { sx, sy: 0 };
    const flanks = horiz
      ? [{ sx: 0, sy: 1 }, { sx: 0, sy: -1 }]
      : [{ sx: 1, sy: 0 }, { sx: -1, sy: 0 }];
    const fromTx = Math.floor(fromX / TILE);
    const fromTz = Math.floor(fromY / TILE);
    const seen = new Set<string>();
    for (const c of [primary, secondary, ...flanks]) {
      if (c.sx === 0 && c.sy === 0) continue;
      const k = `${c.sx},${c.sy}`;
      if (seen.has(k)) continue;
      seen.add(k);
      // Probe the destination tile's center — the same world point the
      // scene's solidity query floors back to that exact tile.
      if (!this.isBlocked((fromTx + c.sx) * TILE + TILE / 2, (fromTz + c.sy) * TILE + TILE / 2)) {
        return c;
      }
    }
    return null;
  }

  /** How many enemies to field this floor (capped so packs stay readable). */
  public enemyCountForFloor(): number {
    return Math.min(this.minAlive + this.floor, 6);
  }

  /** All currently-living enemies (the scene's turn loop iterates this). */
  public aliveEnemies(): Enemy[] {
    return this.enemies.filter((e) => e.isAlive);
  }

  /**
   * Resolve the flavor pool for a spawn point: the biome's pool, or the
   * nearest shore's pool when standing in deep water (water itself is a
   * safe harbor — nothing spawns there). Safe sites (tutorial glade, town)
   * always resolve to an empty pool — no natural encounters inside them.
   */
  private poolFor(x: number, y: number): string[] {
    if (this.isSafeAt(x, y)) return [];
    const pool = BIOME_POOL[solveBiomeAt(x, y)] ?? [];
    if (pool.length > 0) return pool;
    for (const [ox, oy] of SHORE_SCAN) {
      const near = BIOME_POOL[solveBiomeAt(x + ox * TILE, y + oy * TILE)] ?? [];
      if (near.length > 0) return near;
    }
    return [];
  }

  /** Spawn a fresh pack around the player based on the terrain beneath them. */
  async spawnNearPlayer(): Promise<void> {
    const pool = this.poolFor(this.player.x, this.player.y);
    if (pool.length === 0) return; // deep water: no encounter this time
    for (let i = 0; i < this.enemyCountForFloor(); i++) {
      await this.spawnOne(pool);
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
   * Remove one specific enemy without any death payoff (no loot, XP, or kill
   * count) — used when a site rebuild tears down its practice dummies.
   */
  public remove(enemy: Enemy): void {
    const i = this.enemies.indexOf(enemy);
    if (i === -1) return;
    this.onDespawn?.(enemy);
    enemy.destroy();
    this.enemies.splice(i, 1);
  }

  /**
   * Spawn `count` ambushers at the player's position (the Rest system's
   * interrupt payoff). Uses the local biome's pool — an ambush in the Veil
   * wastes fields wastes' horrors — with the same depth scaling and night
   * factor a normal spawn gets.
   */
  public async spawnAmbushers(count: number): Promise<void> {
    const pool = this.poolFor(this.player.x, this.player.y);
    if (pool.length === 0) return;
    for (let i = 0; i < count; i++) {
      await this.spawnOne(pool);
    }
  }

  /**
   * Per-frame maintenance: sync enemy sprites to their (tween-driven) world
   * positions and reap destroyed ones. Enemies never act here — all turn
   * actions flow through actEnemy(), which the scene's TurnDirector paces.
   */
  public update(dt: number): void {
    for (const e of this.enemies) e.update(dt);

    const dead = this.enemies.filter((e) => !e.isAlive);
    for (const e of dead) {
      // Practice dummies are never real kills (playtest fix): no death burst,
      // no loot roll, no XP, no quest credit, no kill counter — the dummy
      // creaks back up at full vitality so the tutorial stays practice-able.
      if (e.getFlavorKey() === "dummy") {
        e.resetForTraining();
        this.onDummyReset?.(e);
        continue;
      }
      // Death-burst particle scatter tinted to the foe's palette accent.
      if (this.effects) {
        const hex = "#" + e.getDeathColor().toString(16).padStart(6, "0");
        this.effects.deathBurst(e.x, e.y, 14, hex);
      }
      // Loot drop: deeper floors raise the odds so endgame brutes/cultists feel
      // rewarding. Rolls from the foe's flavor table (see DROPS), keyed by type.
      this.rollLootFor(e);
      // XP award: base XP per flavor, scaled by the current depth band so
      // deeper (tougher) foes pay more. Levels gained fire the scene flourish.
      this.awardXpFor(e);
      // Notify the scene at the moment of death — it fires the hit flourish
      // and feeds the kill to the quest system (M3b).
      this.onKill?.(e);
      // Detach any tracked lights (glowing eyes) before the entity goes away.
      this.onDespawn?.(e);
      e.destroy();
      this._kills++;
    }
    if (dead.length > 0) this.enemies = this.enemies.filter((e) => dead.indexOf(e) === -1);
  }

  /**
   * One enemy's single turn action (the scene's TurnDirector grants it):
   *
   * - **Adjacent** (within the turn-combat grid) -> strike: play the lunge
   *   beat, then land the depth/night-scaled blow via the wired strike
   *   callback (CombatSystem.damagePlayer).
   * - **Hunting flavor, unprovoked, player far** -> flee one tile away (the
   *   skittish beasts only turn when cornered or wounded).
   * - **Otherwise** -> step one tile toward the player.
   *
   * `onDone` fires once the action's animation completes so the director can
   * pace the next enemy's beat.
   */
  public actEnemy(enemy: Enemy, onDone: () => void): void {
    if (!enemy.isAlive || !this.player.isAlive) {
      onDone();
      return;
    }
    // Passive targets (tutorial dummies) never act — their turn is a free pass.
    if (enemy.behavior === "passive") {
      onDone();
      return;
    }
    const dx = this.player.x - enemy.x;
    const dy = this.player.y - enemy.y;
    const dist = Math.hypot(dx, dy);

    if (dist <= ADJACENT_RADIUS_PX) {
      enemy.playStrike(TURN_STEP_MS, () => {
        enemy.strike(); // fires the wired callback -> damagePlayer(scaled)
        onDone();
      });
      return;
    }
    const fleeing = enemy.behavior === "hunting" && !enemy.provoked && dist > enemy.provokeRadius;
    // M6: foes step around world-solid tiles (deep river, unpassable peak,
    // boulder, town wall) instead of bumping forever — the same detour picker
    // the scene uses for engage approaches. Boxed in by terrain -> hold this turn.
    const dir = this.pickDetourStep(enemy.x, enemy.y, this.player.x, this.player.y, fleeing);
    if (!dir) {
      onDone();
      return;
    }
    enemy.stepCardinal(dir.sx, dir.sy, TURN_STEP_MS, onDone);
  }

  /** Number of *threatening* enemies currently alive — feeds the Threats HUD stat.
   *  Passive targets (training dummies) don't count as threats. */
  public get aliveCount(): number {
    return this.enemies.filter((e) => e.isAlive && e.behavior !== "passive").length;
  }

  /** Total enemies destroyed across the current run. */
  public getKills(): number {
    return this._kills;
  }

  /** Restore the kill counter from a save payload (overhaul M2). */
  public setKills(n: number): void {
    this._kills = Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
  }

  /** Spawn a fresh enemy of `enemyKey` around the player, then track it. */
  private async spawnOne(pool: string[]): Promise<void> {
    // Deeper floors bias toward the tougher half of the encounter table.
    const key =
      Math.random() < 0.4 + this.floor * 0.05 && TOUGH_FLAVORS.length
        ? TOUGH_FLAVORS[Math.floor(Math.random() * TOUGH_FLAVORS.length)]
        : pickEnemyKey(pool);
    const type = ENEMY_TYPES[key] ?? ENEMY_TYPES.wraith;

    // Spread the new member slightly off-center so packs don't stack on one tile.
    const angle = Math.random() * Math.PI * 2;
    const dist = this.spawnRadius / 2 + (Math.random() - 0.5) * 32;
    let x = this.player.x + Math.cos(angle) * dist;
    let y = this.player.y + Math.sin(angle) * dist;

    // M6: never place a foe on a blocker (deep river bed, peak, boulder,
    // fence) — re-roll the ring; if the whole neighborhood is solid, skip
    // this spawn rather than trapping it inside terrain. Safe sites are
    // re-rolled too (playtest fix): the pack gate at poolFor() only checks
    // the PLAYER's tile, so a hero standing just outside the tutorial fence
    // could still draw a foe inside the yard — hostile spawns never cross a
    // safe-site border, however close the roll lands.
    if (this.isBlocked(x, y) || this.isSafeAt(x, y)) {
      let found = false;
      for (let attempt = 0; attempt < 12 && !found; attempt++) {
        const a = Math.random() * Math.PI * 2;
        const d = this.spawnRadius / 2 + (Math.random() - 0.5) * 48;
        const nx = this.player.x + Math.cos(a) * d;
        const ny = this.player.y + Math.sin(a) * d;
        if (!this.isBlocked(nx, ny) && !this.isSafeAt(nx, ny)) {
          x = nx;
          y = ny;
          found = true;
        }
      }
      if (!found) return;
    }

    // Escalating depth: scale this foe's vitality by its floor's depth band.
    await this.place(type, x, y, this.depthScale(this.floor).vitality);
  }

  /**
   * Spawn a specific enemy flavor at an explicit world position (overhaul M3:
   * tutorial dummies, scripted encounters). No pool roll, no tough-flavor
   * bias, and no depth scaling — the caller owns placement and balance.
   * Refuses hostile placements inside safe sites.
   */
  public async spawnAt(key: string, x: number, y: number): Promise<Enemy | null> {
    const type = ENEMY_TYPES[key];
    if (!type) return null;
    if (type.behavior !== "passive" && this.isSafeAt(x, y)) return null;
    return this.place(type, x, y, 1);
  }

  /**
   * Shared spawn pipeline: build the entity, bake its texture, wire the
   * strike callback (hostiles only), apply the vitality multiplier, and
   * register it for the turn loop + reap pass.
   */
  private async place(
    type: (typeof ENEMY_TYPES)[string],
    x: number,
    y: number,
    vitalityMult: number,
  ): Promise<Enemy> {
    const enemy = new Enemy(this.scene, type);
    await enemy.init({ x, y });
    enemy.setTarget(this.player);
    // Strike damage is computed at strike time (depth band + live night bias).
    // Passive targets never strike, so they get no callback at all.
    if (type.behavior !== "passive") {
      enemy.setOnStrike(() => this.damagePlayer(this.strikeDamage(type)));
    }
    // Depth scaling applies to fresh spawns (full-vitality foes only).
    const scaled = Math.round(type.maxVitality * vitalityMult);
    if (enemy.vitality === type.maxVitality && scaled !== type.maxVitality) {
      enemy.vitality = scaled;
    }
    this.onSpawn?.(enemy);
    this.enemies.push(enemy);
    return enemy;
  }

  /** Depth band + night bias -> the damage this foe's blow lands for. */
  private strikeDamage(type: { damage: number }): number {
    const band = DEPTH_BANDS[this.depthBand];
    return Math.max(1, Math.round(type.damage * band.damage * this.nightMult));
  }

  /** Apply a strike's damage to the player (called when an enemy hits). */
  public damagePlayer(amount: number): void {
    this.player.takeDamage(amount);
  }

  /**
   * Bank XP for a slain enemy: the flavor's base XP scaled by the current depth
   * band's vitality multiplier (deeper floors = tougher foes = richer reward).
   * Levels gained fire the scene flourish.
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
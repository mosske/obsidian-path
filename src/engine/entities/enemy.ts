import * as Phaser from "phaser";
import { Player } from "../entities/player";
import { bakeEnemyTexture } from "../assets/enemySprites";
import { TILE } from "../systems/terrain";

/** A single enemy type, chosen per biome by the CombatSystem. */
export interface EnemyType {
  /** Stable key used to look up this type and to name its sprite texture. */
  key: string;
  /** Human-readable name shown in death/game-over text. */
  name: string;
  /**
   * Base movement speed in px/sec — VESTIGIAL in the turn-based loop (every
   * enemy moves exactly one tile per enemy turn), kept for data continuity and
   * future charge/lunge flavour.
   */
  speed: number;
  /** Vitality points before the enemy is destroyed. */
  maxVitality: number;
  /** Base XP awarded on kill (scaled up by the CombatSystem's depth band). */
  xp: number;
  /** Damage dealt to the player when this foe strikes on its turn. */
  damage: number;
  /** Contact radius (px) — legacy real-time field; the TurnDirector uses its
   *  own adjacency constant, but the value stays as data continuity. */
  hitRadius: number;
  /** Seconds between attacks — VESTIGIAL in the turn loop (one action/turn). */
  attackInterval: number;
  /** Two-tone palette feeding the pixel-art sprite bake. */
  palette: { body: number; accent: number };
  /**
   * Behavior flavor. "aggressive" monsters always close to melee range; "hunting"
   * animals flee the player's turn until provoked (player within provokeRadius),
   * then turn aggressive. "passive" targets (tutorial dummies) never move or
   * attack — they exist to be hit.
   */
  behavior: "aggressive" | "hunting" | "passive";
  /** px radius that provokes a hunting enemy to fight instead of flee. */
  provokeRadius: number;
  /**
   * Glowing-eye point light (Lighting Phase B). When present, the owning
   * scene attaches a small colored light that tracks the enemy — wraiths
   * smolder violet, imps gutter ember-red. Omit for mundane beasts.
   */
  eyeLight?: { color: number; radius: number; intensity?: number };
}

/**
 * Enemy type table. Natural-world beasts (rat/boar/wolf) roam the natural
 * biomes; the Veil-corrupted flavors (wraith/imp/frostWight/brute/cultist)
 * belong to the three unnatural pockets. The CombatSystem maps biome key ->
 * flavor pool (see BIOME_POOL).
 */
export const ENEMY_TYPES: Record<string, EnemyType> = {
  rat: {
    key: "rat",
    name: "Giant Rat",
    speed: 130,
    maxVitality: 2,
    xp: 2,
    damage: 1,
    hitRadius: 22,
    attackInterval: 0.6,
    behavior: "hunting", // skittish until cornered
    provokeRadius: 56,
    palette: { body: 0x6e5b4a, accent: 0xe39a9a },
  },
  wraith: {
    key: "wraith",
    name: "Wraith",
    speed: 70,
    maxVitality: 6,
    xp: 8,
    damage: 1,
    hitRadius: 34,
    attackInterval: 0.8,
    behavior: "aggressive", // relentless shadow that always pursues
    provokeRadius: 0,
    palette: { body: 0x2a1f3d, accent: 0x8a5cf6 },
    // Violet eye-glow: the wraith is visible before it rounds the corner.
    eyeLight: { color: 0x8a5cf6, radius: 55, intensity: 0.8 },
  },
  imp: {
    key: "imp",
    name: "Ember Imp",
    speed: 120,
    maxVitality: 3,
    xp: 4,
    damage: 1,
    hitRadius: 26,
    attackInterval: 0.5,
    behavior: "hunting", // flees until the player closes in, then charges
    provokeRadius: 64,
    palette: { body: 0xd94f3d, accent: 0xffb47a },
    // Ember eye-glow: little furnace-sparks trailing the imp through the dark.
    eyeLight: { color: 0xff6a3d, radius: 48, intensity: 0.85 },
  },
  frostWight: {
    key: "frostWight",
    name: "Frost Wight",
    speed: 95,
    maxVitality: 4,
    xp: 6,
    damage: 1,
    hitRadius: 30,
    attackInterval: 0.65,
    behavior: "aggressive", // relentless pursuer
    provokeRadius: 0,
    palette: { body: 0x8fb7c8, accent: 0xcfe8ff },
  },
  boar: {
    key: "boar",
    name: "Wild Boar",
    speed: 150, // charges hard once provoked
    maxVitality: 3,
    xp: 4,
    damage: 1,
    hitRadius: 24,
    attackInterval: 0.7,
    behavior: "hunting", // flees until the player is close
    provokeRadius: 96,
    palette: { body: 0x5b3a29, accent: 0xc98a5a },
  },
  wolf: {
    key: "wolf",
    name: "Dire Wolf",
    speed: 130, // packs of wolves close fast then bite
    maxVitality: 3,
    xp: 5,
    damage: 1,
    hitRadius: 28,
    attackInterval: 0.6,
    behavior: "hunting",
    provokeRadius: 90,
    palette: { body: 0x2b2f3a, accent: 0x9fb3c8 },
  },
  brute: {
    key: "brute",
    name: "Obsidian Brute",
    speed: 55, // slow but hits hard and takes a lot
    maxVitality: 10,
    xp: 14,
    damage: 2,
    hitRadius: 40,
    attackInterval: 1.1,
    behavior: "aggressive",
    provokeRadius: 0,
    palette: { body: 0x1a1520, accent: 0xd94f3d },
  },
  cultist: {
    key: "cultist",
    name: "Cultist",
    speed: 110, // fast striker that lands heavy hits
    maxVitality: 5,
    xp: 10,
    damage: 2,
    hitRadius: 30,
    attackInterval: 0.6,
    behavior: "aggressive",
    provokeRadius: 0,
    palette: { body: 0x2a1f3d, accent: 0x8a5cf6 },
  },
  /**
   * Straw practice dummy — tutorial ground only (overhaul M3). Passive: never
   * moves, never strikes, awards no XP and drops nothing. High vitality so the
   * player can practice several swings and dodges on one target.
   */
  dummy: {
    key: "dummy",
    name: "Training Dummy",
    speed: 0,
    maxVitality: 14,
    xp: 0,
    damage: 0,
    hitRadius: 26,
    attackInterval: 999,
    behavior: "passive",
    provokeRadius: 0,
    palette: { body: 0xb99a5f, accent: 0x8a6f3d },
  },
};

interface EnemyOptions {
  x?: number;
  y?: number;
}

/**
 * Enemy entity controller (turn-based — overhaul M1, §2g).
 *
 * Owns a distinct upright 32×32 pixel-art sprite (baked per flavor from the
 * EnemyType palette via enemySprites.ts), vitality, and the turn actions the
 * scene's TurnDirector grants it: one step toward (or away from) the player,
 * or one strike when adjacent. There is NO real-time chase AI anymore — the
 * world only moves when a turn resolves, which is what kills the dogpiles.
 *
 * Vitality is tracked here so death is local to the enemy; the owning
 * CombatSystem reaps destroyed instances (loot, XP, despawn hooks).
 */
/** Monotonic instance counter — stable ids key lighting attach/detach. */
let nextEnemyId = 1;

export class Enemy {
  /** Stable per-instance id (unique for the session; never reused). */
  public readonly id: number = nextEnemyId++;

  private readonly type: EnemyType;

  /** Owning scene — set in the constructor. */
  private readonly scene: Phaser.Scene;

  /** The player this enemy acts against (assigned by CombatSystem). */
  private target?: Player;

  /** World-space position the sprite is placed at. */
  public x = 0;
  public y = 0;

  /** Maximum vitality this foe spawned with (depth scaling applied by CombatSystem). */
  public maxVitality: number;
  /** Remaining vitality points (<=0 means destroyed). */
  public vitality: number;

  /**
   * Strike lunge offset, tweened during a strike beat and added on top of the
   * entity position by update() — the sprite leans into the blow without the
   * turn logic ever touching world coordinates.
   */
  private lunge = { x: 0, y: 0 };

  /** True while a step tween is in flight (the director won't queue a second). */
  public isStepping = false;

  /** Character sprite, created once init() resolves. */
  private sprite: Phaser.GameObjects.Sprite | null = null;

  /** Sibling enemies in this pack (kept for API continuity; separation is
   *  no longer needed — turn steps are grid-snapped and spawns spread out). */
  private pack: Enemy[] = [];

  /** Damage callback wired at spawn time by the CombatSystem (fires on strike). */
  private attackCallback?: () => void;

  constructor(scene: Phaser.Scene, type: EnemyType) {
    this.scene = scene;
    this.type = type;
    this.maxVitality = type.maxVitality;
    this.vitality = type.maxVitality;
  }

  /** True while this foe still has vitality left. */
  public get isAlive(): boolean {
    return this.vitality > 0;
  }

  /**
   * True once a hunting flavor has been wounded (or cornered) — it stops
   * fleeing and turns aggressive for the rest of the encounter. The
   * CombatSystem's turn-action logic reads this to decide flee vs. charge.
   */
  public get provoked(): boolean {
    return this.provokedFlag;
  }
  private provokedFlag = false;

  /**
   * Apply damage from the player's swing. Clamps at zero and pulses the sprite
   * white for a beat so hits read; the CombatSystem reaps the corpse afterwards.
   */
  public takeDamage(amount: number): void {
    if (!this.isAlive) return;
    this.vitality = Math.max(0, this.vitality - amount);
    // Any wound turns a skittish hunter into an aggressor (no more fleeing).
    if (this.type.behavior === "hunting") this.provokedFlag = true;
    const s = this.sprite;
    if (s && s.active) {
      s.setAlpha(0.35);
      this.scene.tweens.add({
        targets: s,
        alpha: 1,
        duration: 220,
        onComplete: () => {
          if (s.active) s.setAlpha(1);
        },
      });
    }
  }

  /** Assign the player this enemy acts against (set by CombatSystem after spawn). */
  public setTarget(target: Player): void {
    this.target = target;
  }

  /**
   * Training-dummy reset (playtest fix): dummies never die for real — the
   * CombatSystem reaps them back to full vitality instead of paying out loot /
   * XP / quest credit. The sprite pulses white like a hit so the reset reads
   * on screen.
   */
  public resetForTraining(): void {
    this.vitality = this.maxVitality;
    const s = this.sprite;
    if (s && s.active) {
      s.setAlpha(0.35);
      this.scene.tweens.add({
        targets: s,
        alpha: 1,
        duration: 260,
        onComplete: () => {
          if (s.active) s.setAlpha(1);
        },
      });
    }
  }

  /** Register sibling enemies in this pack (API continuity; no longer used). */
  public setPack(pack: Enemy[]): void {
    this.pack = pack;
  }

  /** Wire the strike callback (called once at spawn time by CombatSystem). */
  public setOnStrike(cb: () => void): void {
    this.attackCallback = cb;
  }

  /** Palette accent color for death-burst particles (set by CombatSystem on kill). */
  public getDeathColor(): number {
    return this.type.palette.accent;
  }

  /** Flavor key used for loot tables / flavor lookups (e.g. "wraith", "rat"). */
  public getFlavorKey(): string {
    return this.type.key;
  }

  /** Behavior flavor (hunting animals flee until provoked — the director reads this). */
  public get behavior(): EnemyType["behavior"] {
    return this.type.behavior;
  }

  /** Provoke radius for hunting flavors (the director checks player distance). */
  public get provokeRadius(): number {
    return this.type.provokeRadius;
  }

  /**
   * Glowing-eye light definition for this flavor, or null for mundane beasts.
   * The owning scene attaches/detaches a tracked point light from it
   * (Lighting Phase B); gameplay code must not depend on this existing.
   */
  public get eyeLightDef(): EnemyType["eyeLight"] | null {
    return this.type.eyeLight ?? null;
  }

  /**
   * The live Phaser sprite, or null until init() resolves. Exposed read-only
   * for rendering hooks (e.g. routing the sprite through the Light2D
   * pipeline); gameplay code must use the entity's own fields.
   */
  public get spriteObject(): Phaser.GameObjects.Sprite | null {
    return this.sprite ?? null;
  }

  /** Bakes the flavor's pixel-art texture and creates the sprite at (x, y). */
  async init(opts: EnemyOptions = {}): Promise<void> {
    // Distinct upright pixel-art silhouette per flavor (pixelArt.ts outline
    // pass). generateTexture redraws existing keys, so re-baking is safe.
    bakeEnemyTexture(this.scene, this.type.key, this.type.palette);

    this.x = opts.x ?? 480;
    this.y = opts.y ?? 240;
    // 32px texture at 1.5x = 48px on a 64px tile: chunky and readable, with a
    // visible gutter between neighbours (matches the hero's scale).
    this.sprite = this.scene.add
      .sprite(this.x, this.y, this.type.key)
      .setOrigin(0.5, 0.5)
      .setScale(1.5)
      .setDepth(5); // below the player (depth 10) so characters read on top
    // Face the player at spawn so the silhouette reads "aware" immediately.
    this.updateFacing();
  }

  /** Horizontal facing = flip, never rotation (Tibia-style upright sprites). */
  private updateFacing(): void {
    const t = this.target;
    const s = this.sprite;
    if (!t || !s) return;
    if (t.x !== this.x) s.setFlipX(t.x < this.x);
  }

  /**
   * Per-frame update: syncs the sprite to the entity position (plus the active
   * strike lunge) and keeps facing current. Turn actions come from the scene's
   * TurnDirector — this entity never moves or attacks on its own anymore.
   */
  public update(_dt: number): void {
    const s = this.sprite;
    if (!s) return;
    s.setPosition(
      Math.round(this.x + this.lunge.x),
      Math.round(this.y + this.lunge.y),
    );
    this.updateFacing();
  }

  // --- Turn actions (granted one per turn by the TurnDirector) ---------------

  /**
   * One turn-based step: move exactly one tile (64px) along the dominant axis
   * toward (tx, ty), grid-snapped so foes always land on tile centres. Calls
   * `onDone` when the step completes (the director uses it to pace the enemy
   * phase). No-op (instant onDone) while a step is already in flight.
   */
  public stepToward(tx: number, ty: number, durationMs: number, onDone: () => void): void {
    const dx = tx - this.x;
    const dy = ty - this.y;
    if (dx === 0 && dy === 0) {
      onDone();
      return;
    }
    // Dominant axis only — clean 4-directional reads on the grid.
    const sx = Math.abs(dx) >= Math.abs(dy) ? Math.sign(dx) : 0;
    const sy = sx === 0 ? Math.sign(dy) : 0;
    this.stepInDirection(sx, sy, durationMs, onDone);
  }

  /** One tile AWAY from (tx, ty) — hunting flavors flee until provoked. */
  public stepAwayFrom(tx: number, ty: number, durationMs: number, onDone: () => void): void {
    const dx = this.x - tx;
    const dy = this.y - ty;
    if (dx === 0 && dy === 0) {
      onDone();
      return;
    }
    const sx = Math.abs(dx) >= Math.abs(dy) ? Math.sign(dx) : 0;
    const sy = sx === 0 ? Math.sign(dy) : 0;
    this.stepInDirection(sx, sy, durationMs, onDone);
  }

  /**
   * One cardinal-direction step with an externally chosen direction (M6):
   * stepToward/stepAwayFrom pick the dominant axis blindly, but routing
   * around world-solid tiles (rivers, peaks, forests, walls) is the combat
   * system's job — it picks the direction and hands it back here.
   */
  public stepCardinal(sx: number, sy: number, durationMs: number, onDone: () => void): void {
    this.stepInDirection(sx, sy, durationMs, onDone);
  }

  /** Grid-snapped single-tile step in a cardinal direction. */
  private stepInDirection(sx: number, sy: number, durationMs: number, onDone: () => void): void {
    if (this.isStepping || !this.sprite) {
      onDone();
      return;
    }
    this.isStepping = true;
    const nx = Math.round((this.x + sx * TILE) / TILE) * TILE;
    const ny = Math.round((this.y + sy * TILE) / TILE) * TILE;
    this.scene.tweens.add({
      targets: this,
      x: nx,
      y: ny,
      duration: durationMs,
      ease: "Sine.easeInOut",
      onComplete: () => {
        this.isStepping = false;
        onDone();
      },
    });
  }

  /**
   * Play the strike beat: lunge a few pixels toward the target and back, then
   * fire the wired attack callback (the director applies the damage at the
   * right moment through CombatSystem.damagePlayer).
   */
  public playStrike(durationMs: number, onDone: () => void): void {
    const t = this.target;
    let lx = 0;
    let ly = 0;
    if (t) {
      const dx = t.x - this.x;
      const dy = t.y - this.y;
      const d = Math.hypot(dx, dy) || 1;
      lx = (dx / d) * 12;
      ly = (dy / d) * 12;
    }
    this.lunge = { x: 0, y: 0 };
    this.scene.tweens.add({
      targets: this.lunge,
      x: lx,
      y: ly,
      duration: Math.max(40, durationMs * 0.4),
      yoyo: true,
      ease: "Quad.easeOut",
      onComplete: () => {
        this.lunge = { x: 0, y: 0 };
        onDone();
      },
    });
  }

  /** Called by the CombatSystem when the enemy is destroyed. */
  public destroy(): void {
    this.sprite?.destroy();
    this.sprite = null;
    this.target = undefined;
    this.attackCallback = undefined;
    this.pack = [];
  }

  /** World-space position the terrain system samples noise at. */
  public get worldPos(): Phaser.Math.Vector2 {
    return new Phaser.Math.Vector2(this.x, this.y);
  }

  /** Fires the strike callback (delegates damage to CombatSystem). */
  public strike(): void {
    if (this.attackCallback) this.attackCallback();
  }

  /** Depth-band speed scale — VESTIGIAL in the turn loop (kept for data). */
  public setSpeedScale(_mult: number): void {
    // Turn-based foes move one tile per turn regardless of speed; retained so
    // CombatSystem's spawn wiring stays intact for future lunge/charge flavours.
  }

  /** Floor-band aggression base — VESTIGIAL in the turn loop (kept for data). */
  public setAggression(_mult: number): void {
    // Damage scaling is applied by CombatSystem at strike time instead.
  }

  /** Night/hunt bias — stored; CombatSystem folds it into strike damage. */
  public setNightFactor(_mult: number): void {
    // The scene's enemy-phase logic + CombatSystem.damagePlayer carry the
    // night multiplier; nothing to recompute per enemy anymore.
  }
}
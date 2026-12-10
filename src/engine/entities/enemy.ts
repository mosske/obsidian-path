import * as Phaser from "phaser";
import { Player } from "../entities/player";

/** A single enemy type, chosen per biome by the CombatSystem. */
export interface EnemyType {
  /** Stable key used to look up this type and to name its sprite texture. */
  key: string;
  /** Human-readable name shown in death/game-over text. */
  name: string;
  /** Movement speed in px/sec. */
  speed: number;
  /** Vitality points before the enemy is destroyed. */
  maxVitality: number;
  /** Base XP awarded on kill (scaled up by the CombatSystem's depth band). */
  xp: number;
  /** Contact damage dealt to the player per attack tick. */
  damage: number;
  /** Contact radius (px) around the enemy center when it strikes. */
  hitRadius: number;
  /** Seconds between successful contact attacks on a living target. */
  attackInterval: number;
  /** Two-tone palette for the procedural placeholder sprite. */
  palette: { body: number; accent: number };
  /**
   * Behavior flavor. "aggressive" monsters always pursue and strike; "hunting"
   * animals flee until the player closes within `provokeRadius`, then charge.
   */
  behavior: "aggressive" | "hunting";
  /** px radius around the target that provokes a hunting enemy to attack. */
  provokeRadius: number;
  /**
   * Glowing-eye point light (Lighting Phase B). When present, the owning
   * scene attaches a small colored light that tracks the enemy — wraiths
   * smolder violet, imps gutter ember-red. Omit for mundane beasts.
   */
  eyeLight?: { color: number; radius: number; intensity?: number };
}

/**
 * Enemy type table keyed by biome key (obsidian/ember/frost). The CombatSystem
 * samples the current terrain biome and picks one of these to spawn, so enemy
 * flavor tracks where the player stands on the map.
 */
export const ENEMY_TYPES: Record<string, EnemyType> = {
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
    maxVitality: 2,
    xp: 3,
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
};

interface EnemyOptions {
  x?: number;
  y?: number;
}

/**
 * Enemy entity controller.
 *
 * Decoupled from the scene like Player: it owns a procedural placeholder sprite
 * and simple chase AI (move toward the player, separate from neighbors, strike on
 * contact with an attack cooldown). Vitality is tracked here so death is local to
 * the enemy; the owning CombatSystem removes destroyed instances.
 */
/** Monotonic instance counter — stable ids key lighting attach/detach. */
let nextEnemyId = 1;

export class Enemy {
  /** Stable per-instance id (unique for the session; never reused). */
  public readonly id: number = nextEnemyId++;

  private readonly type: EnemyType;
  private readonly minSeparation = 28; // px, keeps a pack from collapsing

  /** Owning scene — set in the constructor. */
  private scene!: Phaser.Scene;

  /** The player this enemy chases and strikes (assigned by CombatSystem). */
  private target!: Player;

  /** World-space position the sprite is placed at. */
  public x = 0;
  public y = 0;

  /** Remaining vitality points (<=0 means destroyed). */
  public vitality = 1;

  /** Seconds since the last successful contact attack. */
  private attackCooldown = 0;

  /** Per-instance aggression multiplier for deeper floors (set by CombatSystem). >1 shortens the strike cooldown and tightens pack separation, so deeper floors read as harsher. Defaults to neutral (1x). */
  private aggression = 1;

  /** Floor-band aggression base (set by CombatSystem) — before night bias. */
  private bandAggression = 1;

  /**
   * Night/hunt bias (Phase D schedule hook, set by CombatSystem from the sky
   * clock's phase). >1 at night: monsters strike faster and hold tighter pack
   * spacing, so darkness genuinely changes how fights feel.
   */
  private nightFactor = 1;

  /** Per-instance movement multiplier for deeper floors (set by CombatSystem). */
  public speedScale = 1;

  /** Character sprite, created once init() resolves (definite after init). */
  private sprite!: Phaser.GameObjects.Sprite;

  /** Sibling enemies in this pack — used for separation so packs don't stack. */
  private pack: Enemy[] = [];

  /** Damage callback wired at spawn time by the CombatSystem. */
  private attackCallback?: () => void;

  constructor(scene: Phaser.Scene, type: EnemyType) {
    this.scene = scene;
    this.type = type;
    this.vitality = type.maxVitality;
  }

  /** Assign the player this enemy chases (set by CombatSystem after spawn). */
  public setTarget(target: Player): void {
    this.target = target;
  }

  /** Register sibling enemies in this pack (called once at spawn time). */
  public setPack(pack: Enemy[]): void {
    this.pack = pack;
  }

  /** Wire the damage callback (called once at spawn time by CombatSystem). */
  public setOnStrike(cb: () => void): void {
    this.attackCallback = cb;
  }

  /** Palette accent color for death-burst particles (set by CombatSystem on kill). */
  public getDeathColor(): number {
    return this.type.palette.accent;
  }

  /** Flavor key used for loot tables / flavor lookups (e.g. "wraith", "brute"). */
  public getFlavorKey(): string {
    return this.type.key;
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

  /** Binds the keyboard once and bakes an asset-free sprite texture. */
  async init(opts: EnemyOptions = {}): Promise<void> {
    const kb = this.scene.input.keyboard;
    if (kb) {
      // Enemies share no input, but binding is harmless and future-proof.
      for (const code of ["KeyW", "KeyS", "KeyA", "KeyD"]) {
        const kc = Phaser.Input.Keyboard.KeyCodes[code as keyof typeof Phaser.Input.Keyboard.KeyCodes];
        if (kc !== undefined) kb.addKey(kc);
      }
    }

    // Procedural placeholder sprite baked once into a generated texture.
    const g = this.scene.make.graphics({ x: 0, y: 0 }, false);
    this.drawSprite(g);
    await g.generateTexture(this.type.key, 28, 28);

    this.x = opts.x ?? 480;
    this.y = opts.y ?? 240;
    // Tint to the palette accent so the sprite matches its death-burst color.
    this.sprite = this.scene.add.sprite(this.x, this.y, this.type.key)
      .setOrigin(0.5, 0.5)
      .setDepth(5) // below the player (depth 10) so characters read on top
      .setTint(this.type.palette.accent);
  }

  /** Draw a small hostile sprite: dark body with an accent rim and eyes. */
  private drawSprite(g: Phaser.GameObjects.Graphics): void {
    const s = 28;
    g.fillStyle(this.type.palette.body);
    g.fillRect(0, 0, s, s);
    g.lineStyle(1.5, this.type.palette.accent, 1);
    g.strokeRect(1, 1, s - 2, s - 2);
    // Two eyes so the sprite reads as a creature facing its travel direction.
    g.fillStyle(this.type.palette.accent);
    g.fillRect(s * 0.28, s * 0.34, s * 0.16, s * 0.16);
    g.fillRect(s * 0.56, s * 0.34, s * 0.16, s * 0.16);
  }

  /**
   * Resolve the desired unit direction: aggressive monsters always pursue, while
   * hunting animals flee until the player closes within `provokeRadius`, then
   * charge. Returns zero when there is no target or nothing to do.
   */
  private resolveDirection(): Phaser.Math.Vector2 {
    const t = this.target;
    if (!t) return new Phaser.Math.Vector2(0, 0);
    const dir = new Phaser.Math.Vector2(t.x - this.x, t.y - this.y);
    const dist = dir.length();
    if (dist === 0) return new Phaser.Math.Vector2(0, 0);

    // Hunting animals run away until provoked; everyone else closes the gap.
    if (this.type.behavior === "hunting" && dist > this.type.provokeRadius) {
      return dir.normalize().negate();
    }
    return dir.normalize();
  }

  /** Advance the enemy by `dt` seconds given its current axis input. */
  public update(dt: number): void {
    // Deeper floors strike more often — scale the cooldown down toward zero so a
    // band-6 brute lands hits far faster than a floor-0 wraith (aggression >= 1).
    if (this.attackCooldown > 0) this.attackCooldown -= dt * Math.min(1, this.aggression);

    // Push away from nearby pack-mates so spawns don't stack on one tile. Packs
    // tighten as aggression rises — a band-6 pack keeps its spacing tighter than
    // a floor-0 one, reading as a more coordinated threat.
    const dir = this.resolveDirection();
    for (const other of this.pack) {
      if (other === this) continue;
      const dx = this.x - other.x;
      const dy = this.y - other.y;
      const distSq = dx * dx + dy * dy;
      const minSq = this.minSeparation * this.minSeparation;
      if (distSq < minSq && distSq > 0.0001) {
        const d = Math.sqrt(distSq);
        dir.x += (dx / d) * (this.minSeparation - d) * (0.5 + this.aggression * 0.25);
        dir.y += (dy / d) * (this.minSeparation - d) * (0.5 + this.aggression * 0.25);
      }
    }

    const len = dir.length();
    if (len > 0) {
      dir.normalize();
      const spd = this.type.speed * this.speedScale;
      this.x += dir.x * spd * dt;
      this.y += dir.y * spd * dt;
      // Face the direction of travel so a creature sprite reads correctly.
      this.sprite.setAngle(Math.atan2(dir.y, dir.x));
    }

    // Strike on contact with the target's hit radius — but never while the
    // player is invulnerable (mid-swing or mid-dodge/roll). Skipping the whole
    // block leaves the cooldown untouched, so enemies can re-attack right after
    // you finish rolling instead of being locked out for a full interval.
    const t = this.target;
    if (t && this.attackCooldown <= 0 && !t.isInvulnerable) {
      const dx = t.x - this.x;
      const dy = t.y - this.y;
      if (Math.hypot(dx, dy) <= this.type.hitRadius) {
        this.attackCooldown = this.type.attackInterval;
        this.onAttack();
      }
    }
  }

  /** Called by the CombatSystem when the enemy is destroyed. */
  public destroy(): void {
    this.sprite.destroy();
  }

  /** World-space position the terrain system samples noise at. */
  public get worldPos(): Phaser.Math.Vector2 {
    return new Phaser.Math.Vector2(this.x, this.y);
  }

  /** Called by update() when an enemy strikes; delegates damage to combat. */
  private onAttack(): void {
    if (this.attackCallback) this.attackCallback();
  }

  /** Scale this foe's movement speed for deeper floors (set by CombatSystem). */
  public setSpeedScale(mult: number): void {
    this.speedScale = Math.max(0, mult);
  }

  /** Set this foe's floor-band aggression base (set by CombatSystem). */
  public setAggression(mult: number): void {
    this.bandAggression = Math.max(0.5, mult); // clamp so a shallow floor never eases below neutral
    this.recomputeAggression();
  }

  /** Set this foe's night/hunt bias (Phase D: the sky clock drives it). */
  public setNightFactor(mult: number): void {
    this.nightFactor = Math.max(0.5, mult);
    this.recomputeAggression();
  }

  /** Effective aggression = floor band × night bias, clamped at neutral. */
  private recomputeAggression(): void {
    this.aggression = Math.max(0.5, this.bandAggression * this.nightFactor);
  }
}

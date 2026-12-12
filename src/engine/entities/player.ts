import * as Phaser from "phaser";
import { EffectSystem } from "../combat/EffectSystem";
import { bakeHeroTextures } from "../assets/heroSprites";
import { TILE } from "../systems/terrain";
import type { Enemy } from "./enemy";
import type { ItemDef } from "../items/item";

/** Depth the character sprite renders at (above terrain, below death text). */
export const DEPTH_PLAYER = 10;

/** Base melee arc radius in px before any equipped-weapon scaling.
 *  96px reaches orthogonal (64px) AND diagonal (90px) neighbours — the turn
 *  combat grid — so facing still gates hits but adjacency is always reachable. */
const BASE_ARC_RADIUS = 96;
/** Extra arc sweep per weapon rarity tier above common. */
const ARC_PER_TIER = 24;

/** Rarity -> integer tier used to scale attack visuals (1..4). */
function rarityTier(rarity: ItemDef["rarity"]): number {
  switch (rarity) {
    case "uncommon":
      return 2;
    case "rare":
      return 3;
    case "legendary":
      return 4;
    default:
      return 1; // common baseline
  }
}

/**
 * Stat-derived combat modifiers, injected by the owning scene from the
 * CharacterStore (see stats.ts helpers). Kept as an injected reader — not an
 * import — so this entity stays free of store dependencies.
 */
export interface StatModifiers {
  /** Flat bonus melee damage (from Melee Power via meleeDamageBonus()). */
  damageBonus: number;
  /** Movement speed multiplier (from DEX via speedMultiplier()). */
  speedMult: number;
  /** Dodge cooldown in ms (from DEX via dodgeCooldownMs()). */
  dodgeCooldownMs: number;
}

/**
 * Appearance fields the sprite bake reads — a structural mirror of the
 * CharacterStore's Appearance (kept local so this entity never imports a
 * store module; the scene passes `CharacterStore.currentAppearance` through).
 */
export interface SpriteAppearance {
  sex: "male" | "female";
  /** Skin tone hex (#rrggbb). */
  skinTone: string;
  /** Hair style index (0 short, 1 long, 2 mohawk, 3 bald). */
  hairStyle: number;
  /** Hair color hex (#rrggbb). */
  hairColor: string;
  /** Facial hair index (0 none, 1 mustache, 2 beard); men only. */
  facialHair: number;
  /** Face variant index (0 calm, 1 grin, 2 stern). */
  face: number;
}

interface PlayerOptions {
  x?: number;
  y?: number;
  maxVitality?: number;
  /** Optional hit-feedback system (screen shake / flash) wired by the scene. */
  effects?: EffectSystem;
}

/**
 * Player entity controller (turn-based — overhaul M1, §2g).
 *
 * Owns the character's sprite, position, and vitality in the game world.
 * Movement is NO LONGER continuous: the scene's TurnDirector grants the player
 * exactly one action per turn, and this entity executes it as a snappy
 * 1-tile tween (`stepTowards`) or a pose-swap attack beat (`playAttack`). The
 * sprite is an upright 32×32 pixel-art hero (appearance-driven, baked via
 * heroSprites.ts) that flips horizontally on left-facing — it never rotates.
 *
 * The entity stays decoupled from the stores: stat modifiers arrive through
 * `setStatModifiers` (a reader closure), equipment through
 * `setEquipmentProvider`, and appearance through `setAppearance` (which
 * re-bakes the sprite live). Input never touches this class — the scene wires
 * keyboard edges and touch flicks into TurnDirector intents instead.
 */
export class Player {
  /** Owning scene — set in the constructor. */
  private readonly scene: Phaser.Scene;
  private readonly opts: PlayerOptions;

  /** World-space position (step tweens drive these fields directly). */
  public x: number;
  public y: number;

  /** Maximum vitality points (the player's health). */
  public maxVitality: number;
  /** Current vitality points; <=0 means the run is over. */
  public currentVitality: number;
  /** True while the character is alive; flipped to false on death. */
  public isAlive = true;

  /** Normalised facing direction (last move/attack direction). */
  private facing: { x: number; y: number } = { x: 0, y: 1 };
  /** Scene time until which the player cannot be damaged (dodge i-frames). */
  private invulnerableUntil = 0;

  /** Character sprite, created once init() resolves. */
  private sprite: Phaser.GameObjects.Sprite | null = null;
  /** Optional hit-feedback system (screen shake / flash) wired by the scene. */
  private effects?: EffectSystem;

  /** Optional equipment provider, injected by the owning scene at runtime. */
  private equipmentProvider?: () => { weapon?: ItemDef; armor?: ItemDef };
  /** Optional stat-modifier reader (CharacterStore-driven), injected at runtime. */
  private statModifiers?: () => StatModifiers;

  /** Appearance snapshot used by the sprite bake. */
  private appearance: SpriteAppearance = {
    sex: "male",
    skinTone: "#e0ac69",
    hairStyle: 0,
    hairColor: "#3a2a1c",
    facialHair: 0,
    face: 0,
  };

  /** True while a step tween is in flight (input locked mid-step). */
  public isStepping = false;

  constructor(scene: Phaser.Scene, opts: PlayerOptions = {}) {
    this.scene = scene;
    this.opts = opts;
    this.x = opts.x ?? 0;
    this.y = opts.y ?? 0;
    this.maxVitality = opts.maxVitality ?? 3;
    this.currentVitality = this.maxVitality;
    this.effects = opts.effects;
  }

  /**
   * Bake the hero textures and create the character sprite at the spawn point.
   * Must be called once after the Phaser scene is live (textures need a scene
   * to bake into).
   */
  public async init(spawn?: { x?: number; y?: number }): Promise<void> {
    if (spawn) {
      if (spawn.x !== undefined) this.x = spawn.x;
      if (spawn.y !== undefined) this.y = spawn.y;
    }
    bakeHeroTextures(this.scene, this.appearance);
    const sprite = this.scene.add.sprite(this.x, this.y, "hero_idle");
    // 32px texture at 1.5x = 48px on a 64px tile: chunky, readable, and it
    // leaves a visible gutter between neighbours.
    sprite.setOrigin(0.5, 0.5);
    sprite.setScale(1.5);
    sprite.setDepth(DEPTH_PLAYER);
    this.sprite = sprite;
  }

  /** Inject an equipment-bonus provider (called by the scene after construction). */
  public setEquipmentProvider(provider: () => { weapon?: ItemDef; armor?: ItemDef }): void {
    this.equipmentProvider = provider;
  }

  /** Inject a stat-modifier reader (called by the scene after construction). */
  public setStatModifiers(reader: () => StatModifiers): void {
    this.statModifiers = reader;
  }

  /** Update the appearance and re-bake the hero sprite live. */
  public setAppearance(appearance: SpriteAppearance): void {
    this.appearance = { ...appearance };
    if (this.sprite) bakeHeroTextures(this.scene, this.appearance);
  }

  /**
   * Per-frame update: syncs the sprite to the entity position (step tweens
   * drive x/y directly), applies the horizontal flip from facing, and runs the
   * i-frame blink. Turn logic lives in the scene's TurnDirector — this entity
   * never reads input by itself. `dt` is in seconds (kept for API symmetry).
   */
  public update(_dt: number): void {
    if (!this.sprite) return;
    // Always sync: the sprite follows x/y whether idle or mid-step-tween.
    this.sprite.setPosition(Math.round(this.x), Math.round(this.y));
    // Horizontal facing = flip, never rotation (Tibia-style upright sprites).
    if (this.facing.x !== 0) this.sprite.setFlipX(this.facing.x < 0);

    // I-frame blink while invulnerable (dodge window / post-hit grace).
    const now = this.scene.time.now;
    if (this.invulnerableUntil > now) {
      this.sprite.setAlpha(Math.floor(now / 80) % 2 === 0 ? 0.45 : 1);
    } else if (this.sprite.alpha !== 1) {
      this.sprite.setAlpha(1);
    }
  }

  // --- Turn actions ---------------------------------------------------------

  /** Face a direction (normalised); the horizontal component drives the flip. */
  public faceDirection(dx: number, dy: number): void {
    if (dx === 0 && dy === 0) return;
    const len = Math.hypot(dx, dy);
    this.facing = { x: dx / len, y: dy / len };
  }

  /** Current facing (read-only view). */
  public getFacing(): { x: number; y: number } {
    return this.facing;
  }

  /**
   * One turn-based step: tween exactly one tile (64px) in the given direction,
   * grid-snapped so steps always land on tile centres. Calls `onDone` when the
   * step completes (the scene uses it to end the player's turn).
   */
  public stepTowards(dx: number, dy: number, durationMs: number, onDone: () => void): void {
    if (this.isStepping || !this.sprite) {
      onDone();
      return;
    }
    this.faceDirection(dx, dy);
    this.isStepping = true;
    const nx = Math.round((this.x + dx * TILE) / TILE) * TILE;
    const ny = Math.round((this.y + dy * TILE) / TILE) * TILE;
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
   * Play the attack beat: swap to the raised-sword pose for ~200ms, then
   * restore idle. `onDone` fires after the pose window so the scene can apply
   * melee damage at the right moment.
   */
  public playAttack(onDone: () => void): void {
    if (!this.sprite) {
      onDone();
      return;
    }
    this.sprite.setTexture("hero_attack");
    this.scene.time.delayedCall(200, () => {
      if (this.sprite && this.sprite.active) this.sprite.setTexture("hero_idle");
      onDone();
    });
  }

  /**
   * Dodge: hop one tile in the facing direction and go invulnerable long
   * enough to cover the upcoming enemy phase (i-frames make every enemy
   * strike miss while active).
   */
  public dodgeHop(durationMs: number, onDone: () => void): void {
    this.invulnerableUntil = this.scene.time.now + 2400;
    const dx = this.facing.x !== 0 ? Math.sign(this.facing.x) : 0;
    const dy = this.facing.y !== 0 ? Math.sign(this.facing.y) : 1;
    this.stepTowards(dx, dy, durationMs, onDone);
  }

  /** True while the player cannot be damaged (dodge i-frames / hit grace). */
  public get isInvulnerable(): boolean {
    return this.invulnerableUntil > this.scene.time.now;
  }

  /** Apply damage to the player (respects the i-frame window). */
  public takeDamage(amount: number): void {
    if (!this.isAlive || this.isInvulnerable) return;
    this.currentVitality = Math.max(0, this.currentVitality - amount);
    // Brief mercy window so a pack can't chain-stun the player in one round.
    this.invulnerableUntil = this.scene.time.now + 350;
    if (this.effects) this.effects.onHit("#d94f3d", 260);
    if (this.currentVitality <= 0) {
      this.isAlive = false;
      this.currentVitality = 0;
    }
  }

  /** Heal the player, clamped to max vitality. */
  public heal(amount: number): void {
    this.currentVitality = Math.min(this.maxVitality, this.currentVitality + amount);
  }

  /** Set max vitality and scale current vitality proportionally. */
  public setMaxVitality(max: number): void {
    const prevMax = this.maxVitality;
    this.maxVitality = Math.max(1, Math.round(max));
    // Keep the current HP ratio when the ceiling changes.
    if (prevMax > 0) {
      const ratio = this.currentVitality / prevMax;
      this.currentVitality = Math.max(1, Math.round(this.maxVitality * ratio));
    }
  }

  /** Teleport the player to a world position (respawn / spawn). */
  public moveTo(x: number, y: number): void {
    this.x = x;
    this.y = y;
    if (this.sprite) this.sprite.setPosition(Math.round(x), Math.round(y));
  }

  /**
   * Resolve a melee swing against the given enemy list. Returns the enemies
   * damaged this swing (the scene reaps deaths + awards XP afterwards).
   */
  public resolveMeleeHits(enemies: Enemy[]): Enemy[] {
    if (!this.isAlive) return [];
    const bonus = this.statModifiers?.().damageBonus ?? 0;
    const weapon = this.equipmentProvider?.().weapon;
    const tier = weapon ? rarityTier(weapon.rarity) : 1;
    const radius = BASE_ARC_RADIUS + (tier - 1) * ARC_PER_TIER;
    const baseDamage = 1 + bonus;
    const damaged: Enemy[] = [];
    const now = this.scene.time.now;

    for (const e of enemies) {
      if (!e.isAlive) continue;
      const dx = e.x - this.x;
      const dy = e.y - this.y;
      const dist = Math.hypot(dx, dy);
      if (dist > radius) continue;
      // Cone test: the enemy must lie in front of the facing direction.
      if (dist > 1) {
        const dot = (dx / dist) * this.facing.x + (dy / dist) * this.facing.y;
        if (dot <= 0) continue;
      }
      const dmg = Math.max(1, baseDamage);
      e.takeDamage(dmg);
      damaged.push(e);
    }

    // Swing arc feedback.
    if (this.effects && damaged.length > 0) {
      this.effects.hitStop(40);
      this.effects.addArc(this.x, this.y, this.facing.x, this.facing.y);
    }
    return damaged;
  }

  /** World-space position the terrain system samples noise at. */
  public get worldPos(): Phaser.Math.Vector2 {
    return new Phaser.Math.Vector2(this.x, this.y);
  }

  /**
   * The live Phaser sprite, or null until init() has baked frames. Exposed
   * read-only for rendering hooks (e.g. routing the sprite through the
   * Light2D pipeline); gameplay code must use the entity's own fields.
   */
  public get spriteObject(): Phaser.GameObjects.Sprite | null {
    return this.sprite ?? null;
  }

  /** Destroy the sprite and drop references (scene teardown). */
  public destroy(): void {
    this.sprite?.destroy();
    this.sprite = null;
    this.equipmentProvider = undefined;
    this.statModifiers = undefined;
    this.effects = undefined;
  }
}
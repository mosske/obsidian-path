import * as Phaser from "phaser";
import { TouchInput } from "./TouchInput";
import { EffectSystem } from "../combat/EffectSystem";
import { SpriteManager, PLAYER_FRAME_KEYS } from "../assets/SpriteManager";
import type { Enemy } from "./enemy";
import type { ItemDef } from "../items/item";

/** 8-directional movement input state consumed by Player.update(). */
export interface DirectionInput {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
}

/** Minimal touch surface the Player consumes from a TouchInput controller. */
interface TouchLike {
  /** Normalized joystick direction (-1..1 each axis); zero when idle. */
  dir: Phaser.Math.Vector2;
  attack: boolean;
  dodge: boolean;
  inventory: boolean;
}

interface PlayerOptions {
  x?: number;
  y?: number;
  speed?: number;
  maxVitality?: number;
  /** Optional touch controller (mobile); drives movement + action buttons. */
  touch?: TouchInput;
  /** Fired when the inventory/save button is tapped on mobile. */
  onInventory?: () => void;
  /** Optional hit-feedback system (screen shake / flash) wired by the scene. */
  effects?: EffectSystem;
}

/** Physical key codes this controller listens for (WASD + arrows). */
const KEY_CODES = [
  "KeyW",
  "KeyS",
  "KeyA",
  "KeyD",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
];

/** Depth the character sprite renders at (above terrain, below death text). */
export const DEPTH_PLAYER = 10;

/** Base melee arc radius in px before any equipped-weapon scaling. */
const BASE_ARC_RADIUS = 64;
/** Extra arc sweep per weapon rarity tier above common. */
const ARC_PER_TIER = 28;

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
 * import — so this entity stays free of store dependencies, exactly like the
 * equipment provider.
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

/** Parse "#rrggbb" into an int; fall back when the string is missing/malformed. */
function hexToInt(hex: string | undefined, fallback: number): number {
  if (!hex || hex[0] !== "#" || hex.length !== 7) return fallback;
  const n = parseInt(hex.slice(1), 16);
  return Number.isNaN(n) ? fallback : n;
}

/**
 * Player entity controller.
 *
 * Owns the character sprite and 8-directional movement input (WASD + arrows),
 * decoupled from any single scene so it can be reused or tested in isolation.
 * The owning scene binds the keyboard once, then calls init() to bake a multi-frame
 * pixel-art sprite sheet via SpriteManager; update() is called each frame with a
 * delta in seconds.
 *
 * Equipment awareness is injected (not imported) so this module stays free of the
 * inventory singleton: the scene wires setEquipmentProvider() after assets load, and
 * attack/dodge visuals read live weapon/armor tiers from that provider.
 */
export class Player {
  private readonly baseSpeed: number;
  private readonly keyCodes = KEY_CODES.slice();

  /** Owning scene — set in the constructor. */
  private scene!: Phaser.Scene;

  /** Bound physical keys (populated by the scene's keyboard manager). */
  private readonly boundKeys = new Map<string, Phaser.Input.Keyboard.Key>();

  /** Optional touch controller (mobile); drives movement + action buttons. */
  private touch?: TouchInput;
  /** Last normalized joystick direction from the touch layer (null when idle). */
  private _touchDir = new Phaser.Math.Vector2(0, 0);

  /** Character sprite, created once init() resolves (definite after init). */
  private sprite!: Phaser.GameObjects.Sprite;
  /** Optional hit-feedback system (screen shake / flash) wired by the scene. */
  private readonly effect?: EffectSystem;

  /** Current frame state per animation name -> {texture key, frame index}. */
  private frames: Record<string, { key: string; frame: number }> = {};

  /** World-space position the sprite is placed at. */
  public x = 0;
  /** World-space position the sprite is placed at. */
  public y = 0;

  /** Maximum vitality points (the player's health). */
  public maxVitality = 3;
  /** Current vitality points; <=0 means the run is over. */
  public currentVitality = 3;
  /** True while the character is alive; flipped to false on death. */
  public isAlive = true;

  /** Facing direction (last movement vector); defaults right until first move. */
  private facing = new Phaser.Math.Vector2(1, 0);
  /** Milliseconds between allowed attacks. */
  private readonly attackCooldown = 400;
  /** Milliseconds between allowed dodges (baseline; DEX can shorten it). */
  private readonly dodgeCooldown = 650;
  /** Scene-clock timestamp of the last allowed attack (-Infinity: always ready). */
  private _lastAttackAt = Number.NEGATIVE_INFINITY;
  /** Scene-clock timestamp of the last allowed dodge (-Infinity: always ready). */
  private _lastDodgeAt = Number.NEGATIVE_INFINITY;
  /** Timestamp until which the sprite is invulnerable (ms since scene start). */
  private invulnerableUntil = 0;
  /** Seconds remaining on a melee swing's hit window (drives arc + damage). */
  private _attackWindowT = 0;

  /** Optional equipment provider, injected by the owning scene at runtime. */
  private equipmentProvider?: () => { weapon?: ItemDef; armor?: ItemDef };
  /** Optional stat-modifier reader (CharacterStore-driven), injected at runtime. */
  private statModifiers?: () => StatModifiers;
  /** Character appearance the frame bake reads (null = obsidian fallback look). */
  private appearance: SpriteAppearance | null = null;

  /** Animation timer (seconds) for idle/walk frame cycling. */
  private _animT = 0;
  /** Name of the animation sheet currently shown (used when re-baking frames). */
  private _animName = "idle";

  /** Dodge roll state — populated while rolling, cleared when it finishes. */
  private dodging = false;
  private _dodgeT = 0;
  private readonly _dodgeDur = 200; // ms the roll takes to play out
  private readonly _dodgeDist = 96; // px travelled during the roll
  private _dodgeDir = new Phaser.Math.Vector2(1, 0);
  private _dodgeStartX = 0;
  private _dodgeStartY = 0;

  constructor(scene: Phaser.Scene, opts: PlayerOptions = {}) {
    this.scene = scene;
    this.effect = opts.effects;
    this.baseSpeed = opts.speed ?? 160; // px/sec (armor tier scales the effective speed)
    this.maxVitality = opts.maxVitality ?? 3;
    this.currentVitality = this.maxVitality;

    if (opts.touch) {
      this.touch = opts.touch;
      this.touch.bind(scene); // pointer listeners + visible controls + anchors
      this.touch.resize(scene.scale.width, scene.scale.height); // layout for the current viewport
      this.touch.wire({
        move: (v) => {
          this._touchDir = v ?? new Phaser.Math.Vector2(0, 0);
        },
        attack: () => this.attack(),
        dodge: () => this.dodge(),
        inventory: () => opts.onInventory?.(),
      });
    }
  }

  /** Set the touch-driven movement direction from an on-screen joystick. */
  public setTouchDir(v: Phaser.Math.Vector2 | null): void {
    this._touchDir = v ?? new Phaser.Math.Vector2(0, 0);
  }

  /** Move the character to a new world position (used on death / reset). */
  public moveTo(x: number, y: number): void {
    this.x = x;
    this.y = y;
    if (this.sprite) this.sprite.setPosition(x, y);
  }

  /**
   * Apply contact damage. Returns true when the run ends (vitality hit 0).
   * Triggers a brief ember flash on the sprite for tactile feedback.
   */
  public takeDamage(amount: number): boolean {
    this.currentVitality = Math.max(0, this.currentVitality - amount);
    if (this.currentVitality <= 0) {
      this.isAlive = false;
      return true;
    }
    this.flashTint(0xd94f3d, 180); // sprite tints ember-red for a beat
    this.effect?.onHit("#ffffff", 180); // white flash overlay + screen shake on impact
    return false;
  }

  /** Flash the sprite a color for `ms` milliseconds (used for hit feedback). */
  public flashTint(color: number, ms: number): void {
    if (!this.sprite) return;
    this.sprite.setTint(color);
    const time = (this.scene as unknown as {
      time?: { delayedCall(ms: number, cb: () => void): unknown };
    }).time;
    if (time?.delayedCall) time.delayedCall(ms, () => this.sprite.clearTint());
  }

  /** Perform a melee swing. Returns true when the attack was actually allowed. */
  public attack(): boolean {
    const now = this.scene.time.now;
    if (now < this.invulnerableUntil) return false; // still recovering from a dodge
    if (now - this._lastAttackAt < this.attackCooldown) return false; // cooldown active
    this._lastAttackAt = now;
    this.invulnerableUntil = now + 260; // brief i-frames after swinging
    this._attackWindowT = 0.26; // hit window the arc stays live (drives damage)
    this.flashTint(0xffffff, 150); // white "swing" flash for tactile feedback

    // Equip-aware arc: a better weapon widens and quickens the swing sweep.
    let dir = this.facing.clone();
    const w = this.equippedWeapon;
    if (w) {
      const t = rarityTier(w.rarity);
      dir.x *= 1 + t * 0.45;
      dir.y *= 1 + t * 0.45;
    }
    // Directional attack arc (origin = player pos, facing dir) fades over ~260ms.
    this.effect?.addArc(this.x, this.y, dir.x, dir.y);

    // Step the 3-frame attack animation, then reset shortly after it plays.
    const a = this.frames.attack;
    if (a) {
      a.frame = Math.min(2, a.frame + 1);
      this.updateFrame("attack");
      this.scene.time.delayedCall(180, () => {
        if (this.frames.attack === a) {
          a.frame = 0;
          this.updateFrame("attack");
        }
      });
    }
    return true;
  }

  /** Dash in the current facing direction. Returns true when the dodge was allowed. */
  public dodge(): boolean {
    const now = this.scene.time.now;
    if (now < this.invulnerableUntil) return false; // can't roll through a swing
    // DEX shortens the roll cooldown (dodgeCooldownMs); the field is the floor.
    const cd = this.statModifiers?.().dodgeCooldownMs ?? this.dodgeCooldown;
    if (now - this._lastDodgeAt < cd) return false; // cooldown active
    this._lastDodgeAt = now;
    this.invulnerableUntil = now + this._dodgeDur; // i-frames during the roll
    const dir = this.facing.clone();
    if (dir.lengthSq() === 0) dir.set(1, 0); // face right when standing still
    this._dodgeDir = dir;
    this._dodgeStartX = this.x;
    this._dodgeStartY = this.y;
    this.dodging = true;
    this._dodgeT = 0;
    // Seed a fading ghost at the starting position for the trail.
    const g = this.spawnGhost();
    if (g) {
      g.setAlpha(0);
      this.scene.time.delayedCall(this._dodgeDur, () => g.destroy());
    }
    return true;
  }

  /** True while the sprite is invulnerable (mid-swing or mid-dodge). */
  public get isInvulnerable(): boolean {
    return this.scene.time.now < this.invulnerableUntil;
  }

  /** Effective movement speed after armor-tier + DEX scaling. */
  private get moveSpeedMult(): number {
    let m = 1;
    const a = this.equippedArmor;
    if (a) m += rarityTier(a.rarity) * 0.05;
    m *= this.statModifiers?.().speedMult ?? 1; // DEX-driven (stats.ts)
    return m;
  }

  /** Equipable weapon currently in the player's slot (live, via provider). */
  public get equippedWeapon(): ItemDef | undefined {
    const e = this.equipmentProvider?.();
    return e?.weapon;
  }

  /** Equipable armor currently in the player's slot (live, via provider). */
  public get equippedArmor(): ItemDef | undefined {
    const e = this.equipmentProvider?.();
    return e?.armor;
  }

  /** Inject a live equipment reader (wired by the owning scene at runtime). */
  public setEquipmentProvider(fn: (() => { weapon?: ItemDef; armor?: ItemDef }) | undefined): void {
    this.equipmentProvider = fn;
  }

  /** Inject a live stat-modifier reader (CharacterStore-driven, scene-wired). */
  public setStatModifiers(fn: (() => StatModifiers) | undefined): void {
    this.statModifiers = fn;
  }

  /**
   * Set the character's appearance and re-bake the frame sheets so edits show
   * in-world. Safe to call repeatedly; no-ops when nothing changed. Before
   * init() there is nothing to re-bake — init() will bake with this look.
   */
  public async setAppearance(a: SpriteAppearance | null): Promise<void> {
    const p = this.appearance;
    const same =
      (p === null && a === null) ||
      (p !== null &&
        a !== null &&
        p.sex === a.sex &&
        p.skinTone === a.skinTone &&
        p.hairStyle === a.hairStyle &&
        p.hairColor === a.hairColor &&
        p.facialHair === a.facialHair &&
        p.face === a.face);
    if (same) return;
    this.appearance = a;
    if (!this.sprite || !this.sm) return; // not baked yet — init() covers it
    await this.buildFrames();
    // generateTexture replaced the manager's textures under the same keys;
    // re-point the sprite at the regenerated frames so the new look shows now.
    this.updateFrame(this._animName);
  }

  /** True while a melee swing's hit window is live (drives arc + damage). */
  public get isAttacking(): boolean {
    return this._attackWindowT > 0;
  }

  /**
   * Base melee damage: weapon rarity tier + a flat bonus from Melee Power
   * (stats.ts meleeDamageBonus, injected by the scene from the CharacterStore).
   */
  public get attackDamage(): number {
    let d = 1;
    const w = this.equippedWeapon;
    if (w) d += rarityTier(w.rarity) * 0.5;
    d += this.statModifiers?.().damageBonus ?? 0;
    return Math.max(1, Math.round(d));
  }

  /** Effective melee arc radius in px after equipped-weapon scaling. */
  public get attackArcRadius(): number {
    let r = BASE_ARC_RADIUS;
    const w = this.equippedWeapon;
    if (w) r += ARC_PER_TIER * rarityTier(w.rarity);
    return r;
  }

  /**
   * Resolve a live melee swing against nearby enemies: damage any foe inside the
   * arc radius and in front of the facing cone. Weapon rarity widens the sweep
   * (attackArcRadius) and raises attackDamage, so better gear reads as stronger.
   */
  public resolveMeleeHits(enemies: Enemy[]): void {
    if (!this.isAttacking || this.dodging) return;
    const radius = this.attackArcRadius;
    for (const e of enemies) {
      if (e.vitality <= 0) continue; // already reaped by the combat loop
      const dx = e.x - this.x;
      const dy = e.y - this.y;
      const dist = Math.hypot(dx, dy);
      if (dist > radius || dist === 0) continue;
      // Forward cone: the enemy must sit in front of the swing's facing dir.
      const dot = (dx * this.facing.x + dy * this.facing.y) / dist;
      if (dot <= 0) continue;
      e.vitality -= Math.max(1, Math.round(this.attackDamage));
    }
  }

  /** Spawn a fading trail ghost behind the player. Returns null if no sprite yet. */
  private spawnGhost(): Phaser.GameObjects.Sprite | null {
    if (!this.sprite) return null;
    // Phaser's Sprite has no clone(): build a lightweight copy that shares the
    // player's current texture frame, positioned and rotated to match.
    const g = this.scene.add.sprite(
      this.x,
      this.y,
      this.sprite.texture.key,
      this.sprite.frame.name
    );
    g.setAngle(this.sprite.angle);
    g.setDepth(DEPTH_PLAYER + 1); // ghosts sit just above the character
    return g;
  }

  /** The SpriteManager this entity owns for baking its own frame sheets. */
  private sm!: SpriteManager;

  /** Bake the idle/walk/attack pixel sheets into our SpriteManager once. */
  private async buildFrames(): Promise<void> {
    await this.sm.buildFrames("idle", 2, 24, 24, () => this.drawPlayerFrame(0));
    await this.sm.buildFrames("walk", 4, 24, 24, (i) => this.drawPlayerFrame(i / 3));
    await this.sm.buildFrames("attack", 3, 24, 24, () => this.drawPlayerFrame(1.5));
  }

  /**
   * Draw the hero at a pose offset (0=idle, ~0.33=walk, 1.5=swing). With an
   * appearance set, the head/hair/face render from it (skin tone, hair style +
   * color, facial hair, face variant); without one the silhouette stays the
   * obsidian fallback (ember rim, frost-white eyes).
   */
  private drawPlayerFrame(swing: number): void {
    const g = this.sm.currentGraphics; // active off-scene buffer for this builder call
    const s = 24;
    const a = this.appearance;
    const skin = a ? hexToInt(a.skinTone, 0xc68642) : 0x16161b;
    const hair = a ? hexToInt(a.hairColor, 0x2b2b2b) : 0x16161b;

    // Head block (skin tone).
    g.fillStyle(skin);
    g.fillRect(s * 0.29, s * 0.17, s * 0.42, s * 0.33);

    // Hair by style index (0 short, 1 long, 2 mohawk, 3 bald).
    if (a && a.hairStyle !== 3) {
      g.fillStyle(hair);
      if (a.hairStyle === 2) {
        g.fillRect(s * 0.42, s * 0.04, s * 0.16, s * 0.25); // mohawk strip
      } else {
        g.fillRect(s * 0.25, s * 0.12, s * 0.5, s * 0.13); // cap over the crown
        if (a.hairStyle === 1) {
          // Long: side curtains framing the face.
          g.fillRect(s * 0.21, s * 0.12, s * 0.12, s * 0.42);
          g.fillRect(s * 0.67, s * 0.12, s * 0.12, s * 0.42);
        } else {
          // Short: sideburns.
          g.fillRect(s * 0.25, s * 0.25, s * 0.08, s * 0.17);
          g.fillRect(s * 0.67, s * 0.25, s * 0.08, s * 0.17);
        }
      }
    }

    // Facial hair (men only — the UI never offers it for women).
    if (a && a.sex === "male" && a.facialHair > 0) {
      g.fillStyle(hair);
      if (a.facialHair === 1) {
        g.fillRect(s * 0.42, s * 0.38, s * 0.16, s * 0.06); // mustache
      } else {
        g.fillRect(s * 0.33, s * 0.4, s * 0.34, s * 0.14); // beard
      }
    }

    // Eyes — frost-white keeps the hero readable against any skin tone.
    g.fillStyle(0x8fb7c8);
    g.fillRect(s * 0.36, s * 0.27, s * 0.09, s * 0.09);
    g.fillRect(s * 0.55, s * 0.27, s * 0.09, s * 0.09);

    // Face variant: stern adds brows; grin widens the mouth.
    if (a) {
      g.fillStyle(0x16161b);
      if (a.face === 2) {
        g.fillRect(s * 0.34, s * 0.23, s * 0.12, s * 0.03); // stern brow
        g.fillRect(s * 0.54, s * 0.23, s * 0.12, s * 0.03);
      }
      const mouthW = a.face === 1 ? s * 0.2 : s * 0.1;
      g.fillRect(s * 0.5 - mouthW / 2, s * 0.43, mouthW, s * 0.04);
    }

    // Body silhouette (slightly wider when swinging).
    const bodyW = swing > 1 ? s * 0.9 : s;
    g.fillStyle(a ? 0x2a2a33 : 0x16161b); // tunics read greyer once a look exists
    g.fillRect(s * 0.5 - bodyW / 2, s * 0.5, bodyW, s * 0.5);
    // Ember rim.
    g.lineStyle(1.5, 0xd94f3d, 1);
    g.strokeRect(s * 0.5 - bodyW / 2 + 0.5, s * 0.5 + 0.5, bodyW - 1, s * 0.5 - 1);

    // Weapon silhouette in front (tinted by the equipped item at runtime).
    const wx = s * 0.82;
    g.fillStyle(0xdfe7f5);
    if (swing > 1) {
      // Raised blade during a swing.
      g.fillRect(wx, s * 0.3, s * 0.06, s * 0.4);
      g.fillRect(wx - s * 0.02, s * 0.62, s * 0.1, s * 0.08);
    } else {
      // Resting dagger.
      g.fillRect(wx, s * 0.5, s * 0.06, s * 0.4);
      g.fillRect(wx - s * 0.02, s * 0.82, s * 0.1, s * 0.08);
    }
  }

  /** Binds input and bakes a multi-frame pixel-art sprite sheet once. */
  async init(opts: PlayerOptions = {}): Promise<void> {
    const kb = this.scene.input.keyboard;
    if (kb) {
      for (const code of this.keyCodes) {
        const kc = Phaser.Input.Keyboard.KeyCodes[code as keyof typeof Phaser.Input.Keyboard.KeyCodes];
        if (kc !== undefined) this.boundKeys.set(code, kb.addKey(kc));
      }
    }

    // Bake the idle/walk/attack frame sheets once into our own SpriteManager. The catalog
    // maps each logical name to its generated texture key; we read from it here so
    // the entity and registry stay in lockstep (single source of truth).
    this.sm = new SpriteManager(this.scene);
    await this.buildFrames();

    // Frame registry: idle(2) + walk(4) + attack(3), matching PLAYER_FRAME_KEYS().
    this.frames = {
      idle: { key: "idle_0", frame: 0 },
      walk: { key: "walk_0", frame: 0 },
      attack: { key: "attack_0", frame: 0 },
    };

    const x = opts.x ?? 480;
    const y = opts.y ?? 240;
    this.sprite = this.scene.add.sprite(x, y, this.frames.idle.key)
      .setOrigin(0.5, 0.5)
      .setDepth(DEPTH_PLAYER);
    this.x = x;
    this.y = y;
  }

  /** Apply the current frame to the sprite (texture + sub-frame index). */
  private updateFrame(name: string): void {
    this._animName = name;
    const f = this.frames[name];
    if (f && this.sprite) {
      this.sprite.setTexture(f.key);
      this.sprite.setFrame(f.frame);
    }
  }

  /** Draw a small obsidian sprite with an ember rim and frost-white eyes. */
  private drawSprite(g: Phaser.GameObjects.Graphics): void {
    const s = 24; // default texture size
    g.fillStyle(0x16161b);
    g.fillRect(0, 0, s, s);
    g.lineStyle(1.5, 0xd94f3d, 1);
    g.strokeRect(1, 1, s - 2, s - 2);
    g.fillStyle(0x8fb7c8);
    g.fillRect(s * 0.28, s * 0.34, s * 0.16, s * 0.16);
    g.fillRect(s * 0.56, s * 0.34, s * 0.16, s * 0.16);
  }

  /** Resolve a unit direction vector from the four axis inputs (each -1..1). */
  public resolveDirection(input: DirectionInput): Phaser.Math.Vector2 {
    const dir = new Phaser.Math.Vector2();
    if (input.right) dir.x += 1;
    if (input.left) dir.x -= 1;
    if (input.down) dir.y += 1; // y is down in Phaser's coordinate space
    if (input.up) dir.y -= 1;
    const len = dir.length();
    return len > 0 ? dir.normalize() : new Phaser.Math.Vector2(0, 0);
  }

  /** Advance the character by `dt` seconds given its current axis input. */
  public update(dt: number): void {
    // Age out a melee swing's hit window so it stops damaging after ~260ms.
    if (this._attackWindowT > 0) this._attackWindowT -= dt;
    // Dodge roll takes over movement while active; otherwise normal locomotion.
    if (this.dodging) {
      this._dodgeT += dt;
      const t = Math.min(1, this._dodgeT / this._dodgeDur);
      // Interpolate from the start along the facing direction.
      this.x = this._dodgeStartX + this._dodgeDir.x * this._dodgeDist * t;
      this.y = this._dodgeStartY + this._dodgeDir.y * this._dodgeDist * t;
      if (this.sprite) {
        this.sprite.setPosition(this.x, this.y);
        this.sprite.setAngle(Math.atan2(this._dodgeDir.y, this._dodgeDir.x));
      }
      // Leave a fading ghost at the new position each frame for a roll trail.
      const g = this.spawnGhost();
      if (g && t < 1) {
        g.setAlpha(0.5);
        this.scene.time.delayedCall(this._dodgeDur, () => g.destroy());
      }
      if (this._dodgeT >= this._dodgeDur) this.dodging = false;
      return;
    }

    // Touch joystick takes precedence while active; otherwise fall back to keys.
    const dir = this.touch ? this._touchDir : this.resolveDirection(this.readInput());
    if (dir.lengthSq() > 0) {
      // Face the direction of travel so a character sprite reads correctly.
      this.facing = dir;
      if (this.sprite) {
        this.sprite.setAngle(Math.atan2(dir.y, dir.x));
        this.sprite.setPosition(this.x, this.y);
      }
      const spd = this.baseSpeed * this.moveSpeedMult; // armor tier nudges speed up
      this.x += dir.x * spd * dt;
      this.y += dir.y * spd * dt;
      // Cycle the 4-frame walk sheet so a moving character reads as alive.
      if (this._animT >= 0.14) {
        this._animT = 0;
        const w = this.frames.walk;
        if (w) {
          w.frame = (w.frame + 1) % 4;
          this.updateFrame("walk");
        }
      }
    } else {
      // Alternate the idle sheet so a standing character still reads as alive.
      if (this._animT >= 0.4) {
        this._animT = 0;
        const i = this.frames.idle;
        if (i) {
          i.frame = i.frame === 0 ? 1 : 0;
          this.updateFrame("idle");
        }
      }
    }
  }

  /** Read current direction input from the bound physical keys (both keysets). */
  public readInput(): DirectionInput {
    const k = this.boundKeys;
    return {
      up: isDown(k, "ArrowUp") || isDown(k, "KeyW"),
      down: isDown(k, "ArrowDown") || isDown(k, "KeyS"),
      left: isDown(k, "ArrowLeft") || isDown(k, "KeyA"),
      right: isDown(k, "ArrowRight") || isDown(k, "KeyD"),
    };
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
}

/** True if a physical key is currently held (safe when no keyboard exists yet). */
function isDown(k: Map<string, Phaser.Input.Keyboard.Key> | undefined, code: string): boolean {
  if (!k) return false;
  const key = k.get(code);
  return !!key && key.isDown;
}

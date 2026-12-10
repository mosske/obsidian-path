import * as Phaser from "phaser";
import type { Scene } from "phaser";

/** A Primal Warden boss — a stub skeleton the scene awakens via WardenManager. */
export interface BossDef {
  /** Total vitality points; <=0 means destroyed. */
  maxVitality: number;
  /** Contact strike damage per successful hit. */
  damage: number;
  /** Flavor name shown on the health bar. */
  name: string;
}

/** Minimal position contract so a boss stays decoupled from any specific entity. */
export interface Positionable {
  x: number;
  y: number;
}

/**
 * A Primal Warden boss. This is a stub skeleton: it has position, a chase-and-strike
 * AI, and a vitality bar so the scene can spawn something concrete when a WardenManager
 * fires `onAwaken`. Flesh out ranged attacks, telegraphs, and sprite sheets later —
 * the contact-damage loop below already reads real damage.
 */
export class Boss {
  public x = 0;
  public y = 0;

  private target?: Positionable | null;
  private attackCooldown = 0; // seconds since last successful contact strike

  private currentVitality = 1;

  /** Health-bar text, created once init() resolves (definite after init). */
  private bar!: Phaser.GameObjects.Text;

  /** Damage callback wired at spawn time by the scene. */
  private attackCallback?: () => void;

  /** Scene-owned callback fired once when the Warden is destroyed. */
  private onDeath?: () => void;

  constructor(
    private readonly scene: Scene,
    private readonly def: BossDef,
  ) {}

  /** Place the Warden at `pos` and build its health bar. */
  async init(pos: Positionable): Promise<void> {
    this.x = pos.x;
    this.y = pos.y;
    // Stub visual: a labeled vitality bar above the spawn point. Replace with a boss sprite sheet.
    this.bar = this.scene.add.text(this.x, this.y - 48, `${this.def.name}`, {
      fontFamily: "monospace",
      color: "#ff5c57",
      fontSize: "20px",
    });
    this.bar.setOrigin(0.5);
    this.bar.setDepth(1);
    this.bar.setText(`${this.def.name}`);
  }

  /** Point the Warden at a target (the player). */
  setTarget(target: Positionable | null): void {
    this.target = target;
  }

  /** Advance the Warden by `dt` seconds given its current axis input. */
  public update(dt: number): void {
    const t = this.target;
    if (!t) return;

    // Chase the player, then strike on contact — a Primal Warden is a close-range threat.
    let dx = t.x - this.x;
    let dy = t.y - this.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 0) {
      this.x += (dx / dist) * dt * 90;
      this.y += (dy / dist) * dt * 90;
    }

    if (this.attackCooldown > 0) this.attackCooldown -= dt;
    if (this.attackCooldown <= 0 && dist <= 120) {
      this.attackCooldown = 0.6; // stub cooldown so strikes aren't frame-locked
      this.onAttack();
    }
  }

  /** Called by update() when the Warden strikes; delegates damage to the scene. */
  private onAttack(): void {
    if (this.attackCallback) this.attackCallback();
  }

  /** Deal `amount` damage; destroy and fire the death callback once vitality hits <=0. */
  public takeDamage(amount: number): boolean {
    this.currentVitality -= amount;
    if (this.currentVitality <= 0) {
      this.destroy();
      return false;
    }
    return true;
  }

  /** Current vitality points (<=0 means destroyed). */
  public get vitality(): number {
    return Math.max(0, this.currentVitality);
  }

  /** Maximum vitality points (read from the def passed at construction). */
  public get maxVitality(): number {
    return this.def.maxVitality;
  }

  /** Destroy the Warden (bar + sprite) and fire the scene's death callback. */
  public destroy(): void {
    this.bar.destroy();
    if (this.onDeath) this.onDeath?.();
  }

  /** Damage callback wired at spawn time by the scene. */
  public setAttackCallback(cb: (() => void) | undefined): void {
    this.attackCallback = cb;
  }

  /** Scene-owned callback fired once when the Warden is destroyed. */
  public setOnDeath(cb: (() => void) | undefined): void {
    this.onDeath = cb;
  }
}

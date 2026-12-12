/**
 * TurnDirector — the turn-based core state machine (overhaul M1, §2g).
 *
 * The world runs on an explicit turn loop instead of real-time chaos:
 *
 *   PLAYER turn  ->  one action resolves (move / attack / dodge / wait /
 *   use item)  ->  ENEMY turn (every living enemy inside aggro range takes
 *   exactly one action: step toward the player or strike)  ->  PLAYER turn.
 *
 * One action per turn, edge-triggered input (a joystick flick or a key press
 * is ONE step — holding nothing down never queues extra moves), and enemies
 * idle outside aggro range so packs can never dogpile.
 *
 * The director is a plain clock + ordered action queue: the owning scene
 * pushes timed callbacks (`schedule`), and `update(dt)` fires them as their
 * deadline passes. It owns no Phaser objects — the scene drives it and does
 * the tweening — which keeps the turn math testable in isolation.
 */

/** The four states of the turn loop. */
export type TurnPhase =
  /** The player may submit exactly one action. */
  | "player"
  /** The player's action is mid-animation/resolution (input locked). */
  | "resolving"
  /** Enemies are taking their single actions, one after another. */
  | "enemies"
  /** The run ended — the loop is stopped until respawn resets it. */
  | "dead";

/** A queued action with its deadline (ms on the director clock). */
interface QueuedAction {
  at: number;
  fn: () => void;
}

/**
 * Default pacing constants (ms). Steps are snappy (~120ms) so a full round
 * with a few enemies resolves in well under a second, but each action still
 * reads as a discrete beat.
 */
export const TURN_STEP_MS = 120;
export const TURN_ENEMY_BEAT_MS = 150;
/** Aggro range in px: enemies farther than this idle (never dogpile). */
export const AGGRO_RADIUS_PX = 320; // 5 tiles @ 64px
/** Adjacency in px: an enemy within this of the player strikes instead of stepping. */
export const ADJACENT_RADIUS_PX = 92; // covers orthogonal (64) + diagonal (90) neighbours

export class TurnDirector {
  private phase: TurnPhase = "player";
  /** Monotonic ms clock; advanced by update(), deadlines are absolute. */
  private clock = 0;
  /** Pending actions kept sorted by deadline. */
  private queue: QueuedAction[] = [];

  /** Fired whenever the phase changes (the HUD turn indicator listens). */
  public onPhaseChange?: (phase: TurnPhase) => void;

  /** Current loop phase. */
  public getPhase(): TurnPhase {
    return this.phase;
  }

  /** True only while the player may submit an action. */
  public isPlayerTurn(): boolean {
    return this.phase === "player";
  }

  /** True while any animation/resolution is in flight (input locked). */
  public isBusy(): boolean {
    return this.phase !== "player" && this.phase !== "dead";
  }

  /** Advance the clock and fire every action whose deadline has passed. */
  public update(deltaMs: number): void {
    this.clock += deltaMs;
    // Sorted queue: shift from the head until the next deadline is in the future.
    while (this.queue.length > 0 && this.queue[0].at <= this.clock) {
      const action = this.queue.shift()!;
      action.fn();
    }
  }

  /** Queue `fn` to fire `delayMs` from now on the director clock. */
  public schedule(delayMs: number, fn: () => void): void {
    this.queue.push({ at: this.clock + delayMs, fn });
    this.queue.sort((a, b) => a.at - b.at);
  }

  /** Transition to a new phase (no-op when unchanged); notifies the HUD. */
  public setPhase(phase: TurnPhase): void {
    if (this.phase === phase) return;
    this.phase = phase;
    this.onPhaseChange?.(phase);
  }

  /** Drop every queued action without firing it (used on death). */
  public clearQueue(): void {
    this.queue.length = 0;
  }

  /** Hard reset after respawn: empty queue, back to the player's turn. */
  public reset(): void {
    this.queue.length = 0;
    this.clock = 0;
    this.setPhase("player");
  }
}
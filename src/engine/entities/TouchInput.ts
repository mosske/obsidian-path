import * as Phaser from "phaser";
import { isWorldInputEnabled } from "../gameState/uiInput";
import { getSettings } from "../gameState/settings";

/** Callbacks the touch layer drives on the game. */
export interface TouchCallbacks {
  /**
   * A directional step was requested — from a D-pad tap/hold or a swipe
   * gesture. Fires with a cardinal vector (±1, 0 / 0, ±1); the scene funnels it
   * through the same turn-locked `submitStep` the keyboard uses (one step per
   * call, silently dropped when it isn't the player's turn).
   */
  step?: (dx: number, dy: number) => void;
  /** Primary action button pressed (tap). */
  attack?: () => void;
  /** Dodge / roll button pressed. */
  dodge?: () => void;
  /**
   * A world tap was released: a short, near-stationary touch that landed on open
   * ground (not on a control button). The scene routes it — tap an enemy to
   * engage, tap the floor to walk there, tap an NPC for dialog. NPC tap zones
   * ALSO fire their own `obsidian-interact`; the scene de-dupes with a hit test.
   */
  worldTap?: (pointer: Phaser.Input.Pointer) => void;
}

/**
 * On-screen touch controls (Milestone 4, §2h; Part A §2i) — a compact 4-way
 * D-pad (bottom-left), swipe-to-step and tap-to-target gestures across the
 * world, and two action buttons (attack / dodge, bottom-right), all drawn as
 * real Phaser graphics so they're visible on every phone. The old third
 * "bag/padlock" button was removed (Part A): it duplicated the React
 * hotbar's Inventory button. The D-pad can be hidden via Settings →
 * "Show D-pad" for players who prefer tap-to-move + swipe only.
 *
 * Input model (turn-based, one action per beat):
 *  - **D-pad**: tap an arm for one step; hold to keep stepping (the director
 *    drops repeats that land off-turn, so holding never queues a burst).
 *  - **Swipe**: drag on open ground past the swipe threshold and the dominant
 *    axis fires ONE step (edge-triggered, latched until release).
 *  - **Tap**: a short, near-stationary touch on open ground is a world tap —
 *    routed to the scene for tap-to-move / tap-enemy / tap-NPC.
 *  - **Buttons**: attack / dodge / inventory fire on press.
 *
 * Design notes carried over from the joystick version:
 *  - **Screen space**: everything is pinned with `scrollFactor(0)` at a depth
 *    above the lighting shadow-mask, so controls never drift with the camera.
 *  - **Touch-only**: mouse/pen pointers are ignored (`pointer.wasTouch`), so
 *    desktop keeps keyboard + click-to-attack and no phantom D-pad appears.
 *  - **Modal lock**: while a React modal is open (`isWorldInputEnabled()` false)
 *    every handler bails, so taps can never leak through to the world.
 *  - **Decoupled**: intent leaves through the callbacks object — no React, no
 *    direct scene access.
 */

type DpadDir = "up" | "down" | "left" | "right";
type ButtonName = "attack" | "dodge";

const noop = (): void => {};

/** Drag distance (px) that counts as a swipe step. */
const SWIPE_THRESHOLD = 26;
/** Hold-to-repeat: first repeat after this delay, then this cadence (ms). */
const HOLD_DELAY_MS = 400;
const HOLD_REPEAT_MS = 260;

interface Btn {
  x: number;
  y: number;
  r: number;
}

export class TouchInput {
  private cb: Required<TouchCallbacks>;

  private scene: Phaser.Scene | null = null;
  private gfx: Phaser.GameObjects.Graphics | null = null;

  private lastW = -1;
  private lastH = -1;

  /** D-pad geometry (recomputed on resize). */
  private readonly dpad: Record<DpadDir, Btn> = {
    up: { x: 0, y: 0, r: 0 },
    down: { x: 0, y: 0, r: 0 },
    left: { x: 0, y: 0, r: 0 },
    right: { x: 0, y: 0, r: 0 },
  };
  /** Action-button geometry. */
  private readonly attackBtn: Btn = { x: 0, y: 0, r: 0 };
  private readonly dodgeBtn: Btn = { x: 0, y: 0, r: 0 };

  /** D-pad hold-to-repeat state (the pointer id holding an arm). */
  private dpadHold: { dir: DpadDir; pointerId: number; nextRepeatAt: number } | null = null;

  /** World-gesture tracking (swipe / tap), one pointer at a time. */
  private gesture: {
    pointerId: number;
    startX: number;
    startY: number;
    startTime: number;
    swipeFired: boolean;
  } | null = null;

  /** Buttons currently held, for press feedback + to not gesture over them. */
  private readonly pressedBy = new Map<number, ButtonName>();

  /** Visibility gate: coarse pointer => show now; touch laptops => first touch. */
  private everTouched = false;
  private visible = false;

  /** D-pad visibility gate (Settings → "Show D-pad", Part A §2i). */
  private dpadVisible = true;
  /** Settings-change listener handle (removed in destroy()). */
  private readonly onSettingsChanged = (): void => {
    this.dpadVisible = getSettings().showDpad;
    this.redraw();
  };

  constructor(callbacks: TouchCallbacks) {
    this.cb = {
      step: callbacks.step ?? noop,
      attack: callbacks.attack ?? noop,
      dodge: callbacks.dodge ?? noop,
      worldTap: callbacks.worldTap ?? noop,
    };
    this.dpadVisible = getSettings().showDpad;
  }

  /** Replace callbacks (missing keys keep their previous handler). */
  wire(callbacks: TouchCallbacks): void {
    if (callbacks.step) this.cb.step = callbacks.step;
    if (callbacks.attack) this.cb.attack = callbacks.attack;
    if (callbacks.dodge) this.cb.dodge = callbacks.dodge;
    if (callbacks.worldTap) this.cb.worldTap = callbacks.worldTap;
  }

  /** Attach the visible controls + pointer listeners to the given scene. */
  bind(scene: Phaser.Scene): void {
    this.scene = scene;

    // Persistent graphics layer: screen-space (never scrolls), depth 18 — above
    // the night shadow-mask (15), below the death banner (20).
    this.gfx = scene.add.graphics().setDepth(18).setScrollFactor(0);

    // Kill browser gesture handling over the canvas so drags reach us.
    scene.game.canvas.style.touchAction = "none";

    const input = scene.input;
    input.on("pointerdown", this.handleDown, this);
    input.on("pointermove", this.handleMove, this);
    input.on("pointerup", this.handleUp, this);
    input.on("pointerupoutside", this.handleUp, this);

    this.visible = this.detectCoarsePointer();
    this.dpadVisible = getSettings().showDpad;
    if (typeof window !== "undefined") {
      window.addEventListener("obsidian-settings-changed", this.onSettingsChanged);
    }
    this.resize(scene.scale.width, scene.scale.height);
  }

  /**
   * Per-frame hook (the scene calls this from update with `time.now`): drives
   * D-pad hold-to-repeat. Cheap no-op when nothing is held.
   */
  tick(now: number): void {
    const hold = this.dpadHold;
    if (!hold || now < hold.nextRepeatAt) return;
    this.emitStep(hold.dir);
    hold.nextRepeatAt = now + HOLD_REPEAT_MS;
  }

  /**
   * Recompute the D-pad/button anchors from the live viewport. Cheap no-op when
   * nothing changed, so the scene can call this every frame safely.
   */
  resize(w: number, h: number): void {
    if (w <= 0 || h <= 0 || (w === this.lastW && h === this.lastH)) return;
    this.lastW = w;
    this.lastH = h;

    const m = Math.min(w, h);

    // --- D-pad (bottom-left): four circular arms in a plus -------------------
    // Part A (§2i): shrunk ~44% from the M4 sizing and raised clear of the
    // bottom-left save/slot hotbar, so the pad never overlaps React chrome.
    const r = Phaser.Math.Clamp(m * 0.047, 16, 25);
    const spacing = r * 1.5;
    const padX = spacing + r + 14;
    const padY = h - spacing - r - 76;
    this.dpad.up = { x: padX, y: padY - spacing, r };
    this.dpad.down = { x: padX, y: padY + spacing, r };
    this.dpad.left = { x: padX - spacing, y: padY, r };
    this.dpad.right = { x: padX + spacing, y: padY, r };

    // --- Action cluster (bottom-right) ---------------------------------------
    const ar = Phaser.Math.Clamp(m * 0.09, 30, 46);
    this.attackBtn.x = w - ar - 20;
    this.attackBtn.y = h - ar - 60;
    this.attackBtn.r = ar;

    const dr = Math.round(ar * 0.78);
    this.dodgeBtn.x = w - ar * 2 - dr - 38;
    this.dodgeBtn.y = h - dr - 88;
    this.dodgeBtn.r = dr;

    this.redraw();
  }

  /** Tear down graphics + listeners (scene destruction also does this). */
  destroy(): void {
    const input = this.scene?.input;
    if (input) {
      input.off("pointerdown", this.handleDown, this);
      input.off("pointermove", this.handleMove, this);
      input.off("pointerup", this.handleUp, this);
      input.off("pointerupoutside", this.handleUp, this);
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("obsidian-settings-changed", this.onSettingsChanged);
    }
    this.gfx?.destroy();
    this.gfx = null;
    this.scene = null;
  }

  // --- pointer handling ------------------------------------------------------

  private handleDown(p: Phaser.Input.Pointer): void {
    // Mouse/pen belong to the desktop path; the touch layer only listens to real
    // touches. While a modal is open, ignore everything (the DOM overlay usually
    // blocks the canvas first — this is the engine-side guarantee).
    if (!p.wasTouch) return;
    if (!this.everTouched) {
      this.everTouched = true;
      this.visible = true;
    }
    if (!this.visible) return;
    if (!isWorldInputEnabled()) return;

    // D-pad arms first (tap = one step; start hold-to-repeat). Hidden when the
    // player turned the D-pad off in Settings (tap-to-move + swipe remain).
    const dir = this.dpadVisible ? this.hitDpad(p) : null;
    if (dir) {
      this.emitStep(dir);
      const now = this.scene ? this.scene.time.now : 0;
      this.dpadHold = { dir, pointerId: p.id, nextRepeatAt: now + HOLD_DELAY_MS };
      this.redraw();
      return;
    }

    // Action buttons.
    if (this.hitButton(p, this.attackBtn, "attack")) return;
    if (this.hitButton(p, this.dodgeBtn, "dodge")) return;

    // Otherwise: begin a world gesture (swipe / tap), if none is already tracking.
    if (this.gesture === null) {
      this.gesture = {
        pointerId: p.id,
        startX: p.x,
        startY: p.y,
        startTime: this.scene ? this.scene.time.now : 0,
        swipeFired: false,
      };
    }
  }

  private handleMove(p: Phaser.Input.Pointer): void {
    const g = this.gesture;
    if (!g || p.id !== g.pointerId || g.swipeFired) return;
    const dx = p.x - g.startX;
    const dy = p.y - g.startY;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_THRESHOLD) return;
    // Dominant axis wins; fire ONE step and latch until release.
    g.swipeFired = true;
    if (Math.abs(dx) >= Math.abs(dy)) this.cb.step(dx > 0 ? 1 : -1, 0);
    else this.cb.step(0, dy > 0 ? 1 : -1);
  }

  private handleUp(p: Phaser.Input.Pointer): void {
    let changed = false;
    if (this.dpadHold && p.id === this.dpadHold.pointerId) {
      this.dpadHold = null;
      changed = true;
    }
    const pressed = this.pressedBy.get(p.id);
    if (pressed) {
      this.pressedBy.delete(p.id);
      changed = true;
    }
    const g = this.gesture;
    if (g && p.id === g.pointerId) {
      if (!g.swipeFired && isWorldInputEnabled()) this.cb.worldTap(p);
      this.gesture = null;
      changed = true;
    }
    if (changed) this.redraw();
  }

  // --- hit testing ------------------------------------------------------------

  /** True (and returns the direction) when the pointer landed on a D-pad arm. */
  private hitDpad(p: Phaser.Input.Pointer): DpadDir | null {
    const order: DpadDir[] = ["up", "down", "left", "right"];
    for (const dir of order) {
      const b = this.dpad[dir];
      const hr = b.r * 1.25; // forgiving hit radius for small thumbs
      const dx = p.x - b.x;
      const dy = p.y - b.y;
      if (dx * dx + dy * dy <= hr * hr) return dir;
    }
    return null;
  }

  /** True (and fires the callback) when the pointer landed inside a button. */
  private hitButton(p: Phaser.Input.Pointer, btn: Btn, name: ButtonName): boolean {
    const dx = p.x - btn.x;
    const dy = p.y - btn.y;
    const r = btn.r * 1.15;
    if (dx * dx + dy * dy > r * r) return false;
    this.pressedBy.set(p.id, name);
    if (name === "attack") this.cb.attack();
    else this.cb.dodge();
    this.redraw();
    return true;
  }

  private emitStep(dir: DpadDir): void {
    if (dir === "up") this.cb.step(0, -1);
    else if (dir === "down") this.cb.step(0, 1);
    else if (dir === "left") this.cb.step(-1, 0);
    else this.cb.step(1, 0);
  }

  private isPressed(name: ButtonName): boolean {
    for (const pressed of this.pressedBy.values()) {
      if (pressed === name) return true;
    }
    return false;
  }

  private isHolding(dir: DpadDir): boolean {
    return this.dpadHold !== null && this.dpadHold.dir === dir;
  }

  // --- rendering -------------------------------------------------------------

  private detectCoarsePointer(): boolean {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    try {
      return window.matchMedia("(pointer: coarse)").matches;
    } catch {
      return false;
    }
  }

  private redraw(): void {
    const g = this.gfx;
    if (!g) return;
    g.clear();
    if (!this.visible) return;

    if (this.dpadVisible) this.drawDpad(g);
    this.drawButton(g, this.attackBtn, 0xd94f3d, this.isPressed("attack"), "sword");
    this.drawButton(g, this.dodgeBtn, 0x6b9fd8, this.isPressed("dodge"), "dash");
  }

  private drawDpad(g: Phaser.GameObjects.Graphics): void {
    // Faint hub connecting the arms (reads as one D-pad, not four loose dots).
    const cx = (this.dpad.left.x + this.dpad.right.x) / 2;
    const cy = (this.dpad.up.y + this.dpad.down.y) / 2;
    const arm = this.dpad.up.r;
    g.fillStyle(0x0a0a0c, 0.22);
    g.fillRoundedRect(cx - arm * 1.4, cy - arm * 1.4, arm * 2.8, arm * 2.8, arm * 0.5);

    this.drawDpadArm(g, this.dpad.up, "up");
    this.drawDpadArm(g, this.dpad.down, "down");
    this.drawDpadArm(g, this.dpad.left, "left");
    this.drawDpadArm(g, this.dpad.right, "right");
  }

  private drawDpadArm(g: Phaser.GameObjects.Graphics, b: Btn, dir: DpadDir): void {
    const held = this.isHolding(dir);
    // Disc: brighter while held.
    g.fillStyle(0xe7d9c7, held ? 0.5 : 0.24);
    g.fillCircle(b.x, b.y, b.r);
    g.lineStyle(2, 0x0a0a0c, held ? 0.7 : 0.45);
    g.strokeCircle(b.x, b.y, b.r);

    // Arrow glyph pointing outward.
    const ink = 0x241a06;
    g.fillStyle(ink, 0.95);
    const s = b.r * 0.42; // arrow half-size
    g.beginPath();
    if (dir === "up") {
      g.moveTo(b.x, b.y - s);
      g.lineTo(b.x - s, b.y + s * 0.7);
      g.lineTo(b.x + s, b.y + s * 0.7);
    } else if (dir === "down") {
      g.moveTo(b.x, b.y + s);
      g.lineTo(b.x - s, b.y - s * 0.7);
      g.lineTo(b.x + s, b.y - s * 0.7);
    } else if (dir === "left") {
      g.moveTo(b.x - s, b.y);
      g.lineTo(b.x + s * 0.7, b.y - s);
      g.lineTo(b.x + s * 0.7, b.y + s);
    } else {
      g.moveTo(b.x + s, b.y);
      g.lineTo(b.x - s * 0.7, b.y - s);
      g.lineTo(b.x - s * 0.7, b.y + s);
    }
    g.closePath();
    g.fillPath();
  }

  private drawButton(g: Phaser.GameObjects.Graphics, btn: Btn, color: number, pressed: boolean, glyph: "sword" | "dash"): void {
    const { x, y, r } = btn;

    g.fillStyle(color, pressed ? 0.6 : 0.32);
    g.fillCircle(x, y, r);
    g.lineStyle(2, 0xe7d9c7, pressed ? 0.8 : 0.5);
    g.strokeCircle(x, y, r);

    const ink = 0xf3e2ce;
    g.lineStyle(Math.max(2, r * 0.09), ink, 0.95);

    if (glyph === "sword") {
      g.lineBetween(x, y + r * 0.5, x, y - r * 0.55);
      g.lineBetween(x - r * 0.32, y - r * 0.12, x + r * 0.32, y - r * 0.12);
      g.fillStyle(ink, 0.95);
      g.fillCircle(x, y + r * 0.55, r * 0.09);
    } else {
      const c = r * 0.34;
      g.beginPath();
      g.moveTo(x - c, y - c);
      g.lineTo(x + c * 0.4, y);
      g.lineTo(x - c, y + c);
      g.strokePath();
      g.beginPath();
      g.moveTo(x + c * 0.1, y - c);
      g.lineTo(x + c * 1.5, y);
      g.lineTo(x + c * 0.1, y + c);
      g.strokePath();
    }
  }
}
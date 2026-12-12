import * as Phaser from "phaser";

/** Callbacks the touch layer drives on the game. */
export interface TouchCallbacks {
  /**
   * Joystick: fires ONCE per flick with the dominant-axis direction
   * (±1, 0 / 0, ±1) once the thumb deflects past the trigger threshold —
   * the turn-based contract: one flick = one step, never a held stream.
   * `null` is emitted when the joystick finger lifts.
   */
  move?: (v: Phaser.Math.Vector2 | null) => void;
  /** Primary action button pressed (tap). */
  attack?: () => void;
  /** Dodge / roll button pressed. */
  dodge?: () => void;
  /** Inventory / save button pressed. */
  inventory?: () => void;
}

export interface TouchControlOptions {
  joystick: { x: number; y: number; radius: number };
  buttons: {
    attack?: { x: number; y: number };
    dodge?: { x: number; y: number };
    inventory?: { x: number; y: number };
  };
}

type ButtonName = "attack" | "dodge" | "inventory";

const noop = (): void => {};
const noopVec = (_v: Phaser.Math.Vector2 | null): void => {};

/**
 * On-screen touch controls: a virtual joystick (bottom-left) plus three action
 * buttons (bottom-right), drawn as real Phaser graphics so they are visible on
 * every phone — the previous version listened for pointers but rendered
 * nothing, which read as "no mobile controls" to the player.
 *
 * Design notes:
 * - **Screen space**: everything is pinned with `scrollFactor(0)` at a depth
 *   above the lighting shadow-mask, so the controls never drift with the
 *   camera and stay readable through the night veil.
 * - **Touch-only**: handlers ignore mouse/pen pointers (`pointer.wasTouch`),
 *   so desktop clicks keep their meaning (e.g. the death-screen restart) and
 *   no phantom D-pad appears on a desktop browser. The controls reveal
 *   themselves on coarse-pointer devices immediately, and on touch-capable
 *   laptops after the first touch.
 * - **Multi-touch safe**: the joystick tracks one pointer id while a second
 *   finger can tap attack/dodge without disturbing movement.
 * - **Decoupled**: like the rest of the engine, intent leaves through the
 *   callbacks object — no React, no direct scene access.
 */
export class TouchInput {
  private readonly opts: TouchControlOptions;
  private cb: Required<TouchCallbacks>;

  private scene: Phaser.Scene | null = null;
  private gfx: Phaser.GameObjects.Graphics | null = null;

  /** Screen-space layout, recomputed on resize(). */
  private joyX = 0;
  private joyY = 0;
  private joyR = 0;
  private readonly attackBtn = { x: 0, y: 0, r: 0 };
  private readonly dodgeBtn = { x: 0, y: 0, r: 0 };
  private readonly invBtn = { x: 0, y: 0, r: 0 };
  private lastW = -1;
  private lastH = -1;

  /** Joystick drag state: which pointer owns it, and the knob's offset. */
  private joyPointerId: number | null = null;
  private knobX = 0;
  private knobY = 0;
  /**
   * Edge-trigger latch for the turn-based step: true from the moment a flick
   * fires until the thumb returns near centre, so one deflection = exactly
   * one step (re-arming without lifting the finger allows quick double-flicks).
   */
  private flickFired = false;

  /** Button press feedback, keyed by the pointer id that pressed it. */
  private readonly pressedBy = new Map<number, ButtonName>();

  /** Visibility gate: coarse pointer => show now; touch laptops => first touch. */
  private everTouched = false;
  private visible = false;

  constructor(opts: TouchControlOptions, callbacks: TouchCallbacks) {
    this.opts = opts;
    this.cb = {
      move: callbacks.move ?? noopVec,
      attack: callbacks.attack ?? noop,
      dodge: callbacks.dodge ?? noop,
      inventory: callbacks.inventory ?? noop,
    };
  }

  /** Public read-only view of the control layout (joystick + button anchors). */
  get options(): TouchControlOptions {
    return this.opts;
  }

  /** Replace the action callbacks (missing keys keep their previous handler). */
  wire(callbacks: TouchCallbacks): void {
    if (callbacks.move) this.cb.move = callbacks.move;
    if (callbacks.attack) this.cb.attack = callbacks.attack;
    if (callbacks.dodge) this.cb.dodge = callbacks.dodge;
    if (callbacks.inventory) this.cb.inventory = callbacks.inventory;
  }

  /**
   * Attach the visible controls + pointer listeners to the given scene and
   * compute the initial layout from the live viewport.
   */
  bind(scene: Phaser.Scene): void {
    this.scene = scene;

    // Persistent graphics layer: screen-space (never scrolls with the camera),
    // depth 18 — above the night shadow-mask (15) so the controls stay crisp,
    // below the death banner (20).
    this.gfx = scene.add
      .graphics()
      .setDepth(18)
      .setScrollFactor(0);

    // Kill browser gesture handling over the canvas (scroll/zoom/pull-refresh)
    // so drags always reach the joystick. The React container sets the same
    // property on its wrapper; this covers the canvas element itself.
    scene.game.canvas.style.touchAction = "none";

    const input = scene.input;
    input.on("pointerdown", this.handleDown, this);
    input.on("pointermove", this.handleMove, this);
    input.on("pointerup", this.handleUp, this);
    input.on("pointerupoutside", this.handleUp, this);

    // Show immediately on touch-first devices; desktop stays clean.
    this.visible = this.detectCoarsePointer();
    this.resize(scene.scale.width, scene.scale.height);
  }

  /**
   * Recompute the joystick/button anchors from the live viewport size. Cheap
   * no-op when nothing changed, so the scene can call this every frame safely.
   */
  resize(w: number, h: number): void {
    if (w <= 0 || h <= 0 || (w === this.lastW && h === this.lastH)) return;
    this.lastW = w;
    this.lastH = h;

    const m = Math.min(w, h);

    // Joystick: bottom-left, sized relative to the short edge so it scales
    // from small phones to tablets without clipping.
    this.joyR = Phaser.Math.Clamp(m * 0.13, 44, 72);
    this.opts.joystick.x = this.joyX = Math.max(this.joyR + 16, w * 0.14);
    this.opts.joystick.y = this.joyY = h - this.joyR - 84;
    this.opts.joystick.radius = this.joyR;

    // Action cluster: bottom-right. Attack is the big primary button; dodge
    // sits up-left of it; inventory (bag) stacks above attack.
    const ar = Phaser.Math.Clamp(m * 0.09, 30, 46);
    if (this.opts.buttons.attack) {
      this.attackBtn.x = this.opts.buttons.attack.x = w - ar - 20;
      this.attackBtn.y = this.opts.buttons.attack.y = h - ar - 60;
      this.attackBtn.r = ar;
    }

    const dr = Math.round(ar * 0.78);
    if (this.opts.buttons.dodge) {
      this.dodgeBtn.x = this.opts.buttons.dodge.x = w - ar * 2 - dr - 38;
      this.dodgeBtn.y = this.opts.buttons.dodge.y = h - dr - 88;
      this.dodgeBtn.r = dr;
    }

    const ir = Math.round(ar * 0.6);
    if (this.opts.buttons.inventory) {
      this.invBtn.x = this.opts.buttons.inventory.x = w - ar - 20;
      this.invBtn.y = this.opts.buttons.inventory.y = h - ar * 2 - ir - 96;
      this.invBtn.r = ir;
    }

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
    this.gfx?.destroy();
    this.gfx = null;
    this.scene = null;
  }

  // --- pointer handling ------------------------------------------------------

  private handleDown(p: Phaser.Input.Pointer): void {
    // Mouse/pen belong to the desktop path (keyboard + click-to-restart);
    // the touch layer only listens to real touches.
    if (!p.wasTouch) return;
    if (!this.everTouched) {
      this.everTouched = true;
      this.visible = true; // touch-capable laptop: reveal the controls now
    }
    if (!this.visible) return;

    // Buttons first — they sit clear of the joystick zone, so order is safe.
    if (this.hitButton(p, this.attackBtn, "attack")) return;
    if (this.hitButton(p, this.dodgeBtn, "dodge")) return;
    if (this.hitButton(p, this.invBtn, "inventory")) return;

    // Joystick: generous grab zone (1.6x the drawn radius) so a thumb landing
    // anywhere near the stick starts a drag instead of a dead tap.
    const dx = p.x - this.joyX;
    const dy = p.y - this.joyY;
    const grab = this.joyR * 1.6;
    if (dx * dx + dy * dy <= grab * grab && this.joyPointerId === null) {
      this.joyPointerId = p.id;
      this.flickFired = false;
      this.setKnob(dx, dy);
      this.emitFlick();
      this.redraw();
    }
  }

  private handleMove(p: Phaser.Input.Pointer): void {
    if (this.joyPointerId === null || p.id !== this.joyPointerId) return;
    this.setKnob(p.x - this.joyX, p.y - this.joyY);
    this.emitFlick();
    this.redraw();
  }

  private handleUp(p: Phaser.Input.Pointer): void {
    let changed = false;
    if (this.joyPointerId !== null && p.id === this.joyPointerId) {
      this.joyPointerId = null;
      this.knobX = 0;
      this.knobY = 0;
      this.flickFired = false;
      this.cb.move(null);
      changed = true;
    }
    const pressed = this.pressedBy.get(p.id);
    if (pressed) {
      this.pressedBy.delete(p.id);
      changed = true;
    }
    if (changed) this.redraw();
  }

  // --- joystick math ---------------------------------------------------------

  /** Clamp the knob inside the base ring and remember its offset. */
  private setKnob(dx: number, dy: number): void {
    const max = this.joyR * 0.85;
    const len = Math.hypot(dx, dy);
    if (len <= max || len === 0) {
      this.knobX = dx;
      this.knobY = dy;
    } else {
      this.knobX = (dx / len) * max;
      this.knobY = (dy / len) * max;
    }
  }

  /**
   * Edge-triggered flick detection (turn-based movement): the moment the
   * thumb deflects past 60% of the knob's travel, fire ONE step along the
   * dominant axis and latch. The latch re-arms only once the thumb returns
   * near centre (<30%), so holding the stick tilted never queues extra
   * moves, but a quick flick-back-and-flick walks twice.
   */
  private emitFlick(): void {
    const max = this.joyR * 0.85;
    const len = Math.hypot(this.knobX, this.knobY);
    if (!this.flickFired && len >= max * 0.6) {
      const sx = Math.abs(this.knobX) >= Math.abs(this.knobY) ? Math.sign(this.knobX) : 0;
      const sy = sx === 0 ? Math.sign(this.knobY) : 0;
      this.flickFired = true;
      this.cb.move(new Phaser.Math.Vector2(sx, sy));
    } else if (this.flickFired && len < max * 0.3) {
      this.flickFired = false; // re-arm for the next flick
    }
  }

  // --- buttons ---------------------------------------------------------------

  /** True (and fires the callback) when the pointer landed inside the button. */
  private hitButton(p: Phaser.Input.Pointer, btn: { x: number; y: number; r: number }, name: ButtonName): boolean {
    const dx = p.x - btn.x;
    const dy = p.y - btn.y;
    // Slightly forgiving hit radius (1.15x) for small thumbs.
    const r = btn.r * 1.15;
    if (dx * dx + dy * dy > r * r) return false;
    this.pressedBy.set(p.id, name);
    if (name === "attack") this.cb.attack();
    else if (name === "dodge") this.cb.dodge();
    else this.cb.inventory();
    this.redraw();
    return true;
  }

  private isPressed(name: ButtonName): boolean {
    for (const pressed of this.pressedBy.values()) {
      if (pressed === name) return true;
    }
    return false;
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

    this.drawJoystick(g);
    this.drawButton(g, this.attackBtn, 0xd94f3d, this.isPressed("attack"), "sword");
    this.drawButton(g, this.dodgeBtn, 0x6b9fd8, this.isPressed("dodge"), "dash");
    this.drawButton(g, this.invBtn, 0xffd166, this.isPressed("inventory"), "bag");
  }

  private drawJoystick(g: Phaser.GameObjects.Graphics): void {
    const { joyX, joyY, joyR } = this;

    // Base: dark translucent disc with a parchment ring.
    g.fillStyle(0x0a0a0c, 0.3);
    g.fillCircle(joyX, joyY, joyR);
    g.lineStyle(2, 0xe7d9c7, 0.4);
    g.strokeCircle(joyX, joyY, joyR);

    // Inner guide ring (the knob's travel limit).
    g.lineStyle(1, 0xe7d9c7, 0.18);
    g.strokeCircle(joyX, joyY, joyR * 0.85);

    // Knob: follows the finger, clamped inside the base.
    g.fillStyle(0xe7d9c7, this.joyPointerId === null ? 0.4 : 0.6);
    g.fillCircle(joyX + this.knobX, joyY + this.knobY, joyR * 0.42);
    g.lineStyle(2, 0x0a0a0c, 0.5);
    g.strokeCircle(joyX + this.knobX, joyY + this.knobY, joyR * 0.42);
  }

  private drawButton(
    g: Phaser.GameObjects.Graphics,
    btn: { x: number; y: number; r: number },
    color: number,
    pressed: boolean,
    glyph: "sword" | "dash" | "bag",
  ): void {
    const { x, y, r } = btn;

    // Disc: brighter while held.
    g.fillStyle(color, pressed ? 0.6 : 0.32);
    g.fillCircle(x, y, r);
    g.lineStyle(2, 0xe7d9c7, pressed ? 0.8 : 0.5);
    g.strokeCircle(x, y, r);

    const ink = glyph === "bag" ? 0x241a06 : 0xf3e2ce; // dark ink on gold, light elsewhere
    g.lineStyle(Math.max(2, r * 0.09), ink, 0.95);

    if (glyph === "sword") {
      // Blade + crossguard + pommel, pointing up.
      g.lineBetween(x, y + r * 0.5, x, y - r * 0.55);
      g.lineBetween(x - r * 0.32, y - r * 0.12, x + r * 0.32, y - r * 0.12);
      g.fillStyle(ink, 0.95);
      g.fillCircle(x, y + r * 0.55, r * 0.09);
    } else if (glyph === "dash") {
      // Double chevron — the classic "roll/dash" mark.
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
    } else {
      // Bag: rounded body + handle arc.
      g.fillStyle(ink, 0.95);
      g.fillRoundedRect(x - r * 0.42, y - r * 0.12, r * 0.84, r * 0.62, r * 0.12);
      g.beginPath();
      g.arc(x, y - r * 0.12, r * 0.26, Math.PI, Math.PI * 2);
      g.strokePath();
    }
  }
}
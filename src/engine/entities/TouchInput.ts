import * as Phaser from "phaser";

/** Callbacks the touch layer drives on the game. */
export interface TouchCallbacks {
  /** Joystick: normalized vector (-1..1, -1..1), or null when released. */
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

/**
 * Decoupled touch controller. Owns no game objects — it only reads pointer
 * coordinates and relays intent to the game through `callbacks`. Anchors are
 * computed in screen space so they stay on-screen across rotations/resizes,
 * which is what makes a PWA feel native on mobile. The owning scene calls
 * wire() once (to receive callbacks) and resize() whenever the viewport changes.
 */
export class TouchInput {
  private readonly opts: TouchControlOptions;
  private readonly cb: Required<TouchCallbacks>;
  private joyX = 0;
  private joyY = 0;
  private joyR = 0;

  constructor(opts: TouchControlOptions, callbacks: TouchCallbacks) {
    this.opts = opts;
    // Defaults that ignore their arguments until wire() swaps in real closures.
    this.cb = { move: (_v) => {}, attack: () => {}, dodge: () => {}, inventory: () => {} };
    this.wire(callbacks);
  }

  /** Public read-only view of the control layout (joystick + button anchors). */
  get options(): TouchControlOptions {
    return this.opts;
  }

  /** Attach pointer listeners and compute initial joystick/button anchors. */
  bind(scene: Phaser.Scene): void {
    const input = scene.input;
    input.on("pointerdown", (p: Phaser.Input.Pointer) => this.handleDown(p));
    input.on("pointermove", (p: Phaser.Input.Pointer) => this.handleMove(p));
    input.on("pointerup", () => this.handleUp());
    this.relayAnchors();
  }

  /** Replace the action callbacks with fresh closures. */
  wire(callbacks: TouchCallbacks): void {
    this.cb.move = (_v) => {};
    this.cb.attack = () => {};
    this.cb.dodge = () => {};
    this.cb.inventory = () => {};
  }

  /** Recompute joystick/button anchors from the current viewport size. */
  resize(opts: TouchControlOptions): void {
    const w = opts.joystick.x ?? 0;
    const h = opts.joystick.y ?? 0;
    if (w <= 0 || h <= 0) return;

    // Left third of the screen hosts the joystick.
    this.opts.joystick.x = Math.min(w * 0.28, w - 48);
    this.opts.joystick.y = Math.min(h * 0.5, h - 96);
    this.opts.joystick.radius = Math.max(48, Math.min(w, h) * 0.16);

    // Right third hosts the action buttons (portrait stacks them).
    const bx = Math.min(w * 0.72, w - 48);
    if (opts.buttons.attack) opts.buttons.attack.x = bx;
    if (opts.buttons.dodge) opts.buttons.dodge.x = bx;
    if (opts.buttons.inventory) opts.buttons.inventory.x = bx;

    this.relayAnchors();
  }

  private relayAnchors(): void {
    const j = this.opts.joystick;
    if (!j.x || !j.y) return; // no joystick configured → ignore touch movement
    this.joyX = j.x;
    this.joyY = j.y;
    this.joyR = j.radius ?? 0;
  }

  private handleDown(p: Phaser.Input.Pointer): void {
    const dx = p.x - this.joyX!;
    const dy = p.y - this.joyY!;
    if (this.withinCircle(dx, dy, this.joyR)) {
      // Start a drag on the joystick center.
      this.cb.move(new Phaser.Math.Vector2(1, 0));
    } else if (this.hitButton(p.x, p.y, this.opts.buttons)) {
      // A tap landed on an action button → fire it once.
    }
  }

  private handleMove(p: Phaser.Input.Pointer): void {
    const dx = p.x - this.joyX!;
    const dy = p.y - this.joyY!;
    if (!this.withinCircle(dx, dy, this.joyR)) return;
    // Normalize to a unit vector so movement speed is independent of drag length.
    let len = Math.hypot(dx, dy);
    if (len === 0) {
      this.cb.move(null);
      return;
    }
    const nx = dx / len;
    const ny = dy / len;
    this.cb.move(new Phaser.Math.Vector2(nx, ny));
  }

  private handleUp(): void {
    // Release the joystick.
    this.cb.move(null);
  }

  /** True when (x,y) is within `radius` of the joystick center. */
  private withinCircle(x: number, y: number, radius?: number): boolean {
    const r = radius ?? 0;
    return x * x + y * y <= r * r;
  }

  /** True when (x,y) is inside any configured action button. */
  private hitButton(
    x: number,
    y: number,
    buttons: TouchControlOptions["buttons"]
  ): boolean {
    for (const [name, btn] of Object.entries(buttons)) {
      if (!btn || !isFinite(btn.x) || !isFinite(btn.y)) continue;
      const dx = x - btn.x!;
      const dy = y - btn.y!;
      const r2 = this.opts.joystick.radius * this.opts.joystick.radius;
      if (dx * dx + dy * dy <= r2) {
        this.press(name);
        return true;
      }
    }
    return false;
  }

  private press(name: string): void {
    switch (name) {
      case "attack":
        this.cb.attack();
        break;
      case "dodge":
        this.cb.dodge();
        break;
      case "inventory":
        this.cb.inventory();
        break;
    }
  }
}

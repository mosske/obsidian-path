/**
 * Audio manager — chiptune/FM-synth SFX stub built on the WebAudio API so the
 * engine ships no audio assets. Each effect is a short procedural tone; real
 * samples can be dropped in later without touching any caller (they just call
 * `onSfx(name)`).
 */

/** The combat/gameplay sounds this manager produces. */
export type SfxName =
  | "attack"
  | "hit"
  | "pickup"
  | "dodge"
  | "harshness"
  | "boss_hit"
  | "fragment";

/** Minimal audio surface the scene consumes, so it can be mocked in tests. */
export interface AudioManagerLike {
  /** True when audio output is active (muted by default until a gesture). */
  enabled: boolean;
  /** Toggle the master mute (mobile browsers require a user gesture to start audio). */
  setEnabled(v: boolean): void;
  /** Play one named sound. No-op when disabled or unsupported. */
  onSfx(name: SfxName): void;
}

interface AudioLike {
  resume(): Promise<void> | undefined;
  createOscillator(): OscillatorNode;
  createGain(): GainNode;
  createBufferSource(): AudioBufferSourceNode;
  createWaveShaper(): WaveShaperNode;
  destination: AudioDestinationNode;
}

function getAudioCtor(): typeof AudioContext | undefined {
  const g = globalThis as unknown as {
    webkitAudioContext?: typeof AudioContext;
    AudioContext?: typeof AudioContext;
  };
  return g.webkitAudioContext || g.AudioContext;
}

/**
 * Procedural chiptune SFX. Constructed lazily on first call (browsers block audio
 * until a user gesture, so the scene enables it after the first tap).
 */
export class AudioManager implements AudioManagerLike {
  private ctx?: AudioContext;

  constructor() {
    try {
      const AC = getAudioCtor();
      if (AC) this.ctx = new AC();
    } catch {
      /* audio unavailable — stay disabled */
    }
  }

  private _enabled = false;

  /** Whether an AudioContext is available and currently running. */
  get enabled(): boolean {
    return !!this.ctx && this._enabled;
  }

  setEnabled(v: boolean): void {
    this._enabled = v;
  }

  private ensure(): AudioContext | null {
    if (!this.ctx) return null;
    // Resume on first user gesture (required by browser autoplay policies).
    const p = this.ctx.resume?.();
    if (p && typeof p.then === "function") void p.catch(() => {});
    return this.ctx;
  }

  /** Play one named sound. No-op when disabled or unsupported. */
  onSfx(name: SfxName): void {
    if (!this.enabled) return;
    const ctx = this.ensure();
    if (!ctx) return;
    switch (name) {
      case "attack":
        this.swoosh(ctx);
        break;
      case "hit":
        this.hit(ctx);
        break;
      case "pickup":
        this.pickup(ctx);
        break;
      case "dodge":
        this.roll(ctx);
        break;
    }
  }

  /** A rising square-wave swoosh for a melee swing. */
  private swoosh(ctx: AudioContext): void {
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "square";
    osc.frequency.setValueAtTime(220, t);
    osc.frequency.exponentialRampToValueAtTime(880, t + 0.12);
    gain.gain.setValueAtTime(0.14, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.17);
  }

  /** A short descending blip for a damage landing. */
  private hit(ctx: AudioContext): void {
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "square";
    osc.frequency.setValueAtTime(320, t);
    osc.frequency.exponentialRampToValueAtTime(120, t + 0.09);
    gain.gain.setValueAtTime(0.18, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.11);
  }

  /** A little ascending arpeggio for an item pickup. */
  private pickup(ctx: AudioContext): void {
    const notes = [523, 659, 784, 1047]; // C5..C6
    const t = ctx.currentTime;
    notes.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "square";
      const at = t + i * 0.07;
      osc.frequency.setValueAtTime(f, at);
      gain.gain.setValueAtTime(0.12, at);
      gain.gain.exponentialRampToValueAtTime(0.001, at + 0.14);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.15);
    });
  }

  /** A downward filtered whoosh for a dodge roll. */
  private roll(ctx: AudioContext): void {
    const t = ctx.currentTime;
    const src = ctx.createOscillator();
    const gain = ctx.createGain();
    const shaper = ctx.createWaveShaper();
    // Curved frequency sweep for a whooshing tail.
    const curve = new Float32Array(440);
    for (let i = 0; i < curve.length; i++) {
      const x = (i / (curve.length - 1)) * 2 - 1;
      curve[i] = 1 + 0.6 * Math.sin(x * Math.PI);
    }
    shaper.curve = curve;
    src.type = "sawtooth";
    src.frequency.setValueAtTime(900, t);
    src.frequency.exponentialRampToValueAtTime(220, t + 0.25);
    gain.gain.setValueAtTime(0.14, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    src.connect(shaper).connect(gain).connect(ctx.destination);
    src.start(t);
    src.stop(t + 0.32);
  }
}

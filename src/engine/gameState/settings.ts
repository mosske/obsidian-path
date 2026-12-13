/**
 * Player settings (overhaul M2) — a tiny localStorage-backed store the
 * Settings screen writes and the engine reads at boot.
 *
 * Deliberately SSR-safe: every access is guarded with `typeof window`, so
 * importing this module during prerender is harmless (matching the
 * SaveManager / CharacterStore convention).
 */

export interface GameSettings {
  /** Sound effects on/off (AudioManager.setEnabled at scene boot). */
  sfx: boolean;
  /** Show the on-screen 4-way D-pad (Part A §2i). Off = tap-to-move + swipe only. */
  showDpad: boolean;
}

const SETTINGS_KEY = "obsidian-path.settings.v1";

export const DEFAULT_SETTINGS: GameSettings = { sfx: true, showDpad: true };

/** Read the stored settings, falling back to defaults field-by-field. */
export function getSettings(): GameSettings {
  if (typeof window === "undefined") return { ...DEFAULT_SETTINGS };
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return {
      sfx: typeof parsed.sfx === "boolean" ? parsed.sfx : DEFAULT_SETTINGS.sfx,
      showDpad:
        typeof parsed.showDpad === "boolean" ? parsed.showDpad : DEFAULT_SETTINGS.showDpad,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/** Merge a patch into the stored settings and persist (never throws). */
export function updateSettings(patch: Partial<GameSettings>): GameSettings {
  const next = { ...getSettings(), ...patch };
  if (typeof window === "undefined") return next;
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  } catch {
    /* storage blocked — settings stay in-memory for this session */
  }
  return next;
}
/**
 * World seed registry (Part B, §2i B1).
 *
 * The world is generated 100% procedurally from a seed string: every noise
 * field (height / moisture / temperature / corruption / rivers / fords /
 * passes) is derived from it, so one seed fully determines a run's world —
 * biomes, lakes, rivers, mountain passes, and (from B2 on) settlements and
 * roads. Two rules keep that truth intact:
 *
 *  1. **A fresh random seed on every New Game.** The scene's New Game boot
 *     calls `ensurePlayableWorldSeed()` — a fresh random seed, validated
 *     playable (a connected continent around the tutorial glade) before the
 *     first noise sample is taken.
 *  2. **Saves carry their seed.** Every named save stores the seed its world
 *     was generated under (`SavePayload.worldSeed`), and restoring a save
 *     re-keys the fields to that seed before anything rebuilds — so a loaded
 *     run lands on the exact world it was saved in, while legacy saves (no
 *     seed field) fall back to the historical default world.
 *
 * Pure + SSR-safe: no browser globals at module scope (the generator probes
 * `crypto.getRandomValues` at call time and falls back to Math.random).
 */

/** The historical default world seed — legacy saves (no seed field) restore it. */
export const DEFAULT_WORLD_SEED = "obsidian-path-world";

/** The seed the running world is currently generated from. */
let currentSeed: string = DEFAULT_WORLD_SEED;

/** The active world seed. */
export function getWorldSeed(): string {
  return currentSeed;
}

/**
 * Re-key the whole world to `seed`. Called before any noise field is sampled:
 * at New Game boot (a fresh validated seed) and when a save restores its own.
 * An empty/blank seed falls back to the default world.
 */
export function setWorldSeed(seed: string): void {
  currentSeed = seed && seed.trim() ? seed : DEFAULT_WORLD_SEED;
}

/** 32-char alphabet: lowercase + digits, avoids look-alike glyphs. */
const SEED_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";

/** `len` random characters from the seed alphabet (crypto when available). */
function randomSeedChars(len: number): string {
  let out = "";
  const cryptoObj = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    const buf = new Uint8Array(len);
    cryptoObj.getRandomValues(buf);
    for (let i = 0; i < len; i++) out += SEED_ALPHABET[buf[i] % SEED_ALPHABET.length];
    return out;
  }
  for (let i = 0; i < len; i++) {
    out += SEED_ALPHABET[Math.floor(Math.random() * SEED_ALPHABET.length)];
  }
  return out;
}

/** A fresh, reasonably-unique random world seed (the New Game flow). */
export function newWorldSeed(): string {
  return `world-${randomSeedChars(6)}-${randomSeedChars(6)}-${Date.now().toString(36)}`;
}
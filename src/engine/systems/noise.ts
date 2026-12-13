import SimplexNoise from "simplex-noise";

/**
 * Shared, **seeded** 2D noise fields for terrain / biome generation.
 *
 * Determinism matters: the world is an infinite procedural map that the player
 * traverses, and (from Milestone 2 on) a saved game restores the player's exact
 * world position. If the noise were re-randomised on every load, the same world
 * coordinate would resolve to a different biome and the save would lie. Seeding
 * each field with a fixed string makes the whole world reproducible across
 * sessions and reloads.
 *
 * Four independent fields feed the biome solver (biomes.ts):
 *  - **height**    — elevation; drives water / beaches / mountains.
 *  - **moisture**  — wetness; drives forest / marsh / desert aridity.
 *  - **temp**      — warmth; drives snow / desert bands (combined with height).
 *  - **corruption**— the Veil; a sparse field that punches unnatural, corrupted
 *                    pockets (obsidian/ember/frost) into the natural world.
 */

/** Fixed world seed — changing this reshapes the entire world. */
const WORLD_SEED = "obsidian-path-world";

const heightNoise = new SimplexNoise(`${WORLD_SEED}-height`);
const moistureNoise = new SimplexNoise(`${WORLD_SEED}-moisture`);
const tempNoise = new SimplexNoise(`${WORLD_SEED}-temp`);
const corruptionNoise = new SimplexNoise(`${WORLD_SEED}-veil`);
// Milestone 6 fields: winding rivers, their fords, and mountain passes.
const riverNoise = new SimplexNoise(`${WORLD_SEED}-rivers`);
const riverWarpNoise = new SimplexNoise(`${WORLD_SEED}-riverwarp`);
const fordNoise = new SimplexNoise(`${WORLD_SEED}-fords`);
const passNoise = new SimplexNoise(`${WORLD_SEED}-passes`);

/** Two-octave helper: a base frequency plus a finer detail octave. */
function fbm(n: SimplexNoise, x: number, z: number, freq: number, detail: number): number {
  return n.noise2D(x * freq, z * freq) * 0.72 + n.noise2D(x * freq * 2.7, z * freq * 2.7) * detail;
}

/** Sample normalized height noise in the range [-1, 1]. */
export function sampleHeight(x: number, z: number): number {
  return fbm(heightNoise, x, z, 0.018, 0.28);
}

/** Sample normalized moisture noise in the range [-1, 1] (wetter = higher). */
export function sampleMoisture(x: number, z: number): number {
  return fbm(moistureNoise, x + 913, z - 457, 0.012, 0.2);
}

/** Sample normalized temperature noise in the range [-1, 1] (hot = higher). */
export function sampleTemperature(x: number, z: number): number {
  return fbm(tempNoise, x - 611, z + 289, 0.01, 0.18);
}

/**
 * Sample the Veil-corruption field in [-1, 1]. Rare by design: the biome solver
 * only treats values above ~0.5 as corrupted ground, so Veil pockets stay
 * sparse, unnatural scars in the natural world.
 */
export function sampleCorruption(x: number, z: number): number {
  return fbm(corruptionNoise, x + 377, z + 811, 0.03, 0.15);
}

// --- Milestone 6: rivers, fords, mountain passes ------------------------------
//
// Rivers are the zero-contour of a slow noise field: the set of points where
// the field crosses zero forms long winding curves across the whole plane. A
// slow coordinate warp makes the contours snake, and |value| doubles as the
// channel's depth profile — small values hug the riverbed (deep), larger
// values form the wadeable banks. Thresholds live in world/solidity.ts.

/** River-channel frequency (features span ~70 tiles — long winding rivers). */
const RIVER_FREQ = 0.00025;
/** Meander warp: amplitude (px) + frequency of the offset field. */
const RIVER_WARP_AMP = 200;
const RIVER_WARP_FREQ = 0.0008;

/**
 * River channel field at a world point. Returns |channel value| in [0, ~1]:
 * values near 0 trace the riverbed (deep water), rising toward the banks.
 * The caller compares against the depth thresholds in world/solidity.ts.
 */
export function sampleRiverChannel(x: number, z: number): number {
  // Meander: offset the sample point by a slow warp field so the zero-contour
  // snakes the way real rivers do instead of tracing a smooth curve.
  const wx = x + RIVER_WARP_AMP * riverWarpNoise.noise2D((x + 91) * RIVER_WARP_FREQ, (z - 33) * RIVER_WARP_FREQ);
  const wz = z + RIVER_WARP_AMP * riverWarpNoise.noise2D((x - 57) * RIVER_WARP_FREQ, (z + 71) * RIVER_WARP_FREQ);
  return Math.abs(riverNoise.noise2D(wx * RIVER_FREQ, wz * RIVER_FREQ));
}

/**
 * Ford field in [-1, 1]: high values mark shallow, crossable stretches of a
 * deep river. Rare by design (the solidity module only fords the top slice),
 * so deep rivers stay genuine obstacles with occasional crossings.
 */
export function sampleFord(x: number, z: number): number {
  return fbm(fordNoise, x - 733, z + 419, 0.008, 0.18);
}

/**
 * Mountain-pass field in [-1, 1]: high values carve walkable corridors through
 * the impassable mountain biome, so ranges read as walls with rare passes.
 */
export function sampleMountainPass(x: number, z: number): number {
  return fbm(passNoise, x + 197, z - 631, 0.006, 0.2);
}
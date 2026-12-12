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
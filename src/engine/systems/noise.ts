import SimplexNoise from "simplex-noise";
import { getWorldSeed } from "../world/worldSeed";

/**
 * Shared, **seeded** 2D noise fields for terrain / biome generation.
 *
 * Determinism matters: the world is an infinite procedural map that the player
 * traverses, and a saved game restores the player's exact world position. If
 * the noise were re-randomised mid-run, the same world coordinate would resolve
 * to a different biome and the save would lie. Every field is derived from ONE
 * world seed (`world/worldSeed.ts`), so a run's whole world — biomes, lakes,
 * rivers, passes — is reproducible from that seed alone:
 *
 *  - **New Game** rolls a fresh random seed (validated playable by
 *    world/seedCheck.ts) before the first sample is taken.
 *  - **Saves** carry their seed (`SavePayload.worldSeed`); restoring re-keys
 *    the fields to it, so the loaded world is the saved world.
 *
 * Four independent fields feed the biome solver (biomes.ts):
 *  - **height**    — elevation; drives water / beaches / mountains.
 *  - **moisture**  — wetness; drives forest / marsh / desert aridity.
 *  - **temp**      — warmth; drives snow / desert bands (combined with height).
 *  - **corruption**— the Veil; a sparse field that punches unnatural, corrupted
 *                    pockets (obsidian/ember/frost) into the natural world.
 *
 * Part B (§2i B1) stretched the biome fields to **Candidate-B frequencies**:
 * the original scales (height 0.018 etc.) produced "confetti" geography — every
 * tile cluster resolved to its own biome, so biomes read as static and travel
 * hit biome noise instead of landscapes. Candidate B stretches the same fields
 * ~30x, giving coherent continents, climate bands, and mountain ranges (tuning
 * harness: 8/8 town placements + 200/200 glade-reachability under the B1
 * seed-validity check). The river/ford fields keep their original human-scale
 * frequencies — rivers stay winding streams, not continental seams.
 */

// --- Candidate-B field frequencies (Part B §2i B1) -----------------------------
const HEIGHT_FREQ = 0.0006;
const HEIGHT_DETAIL = 0.28;
const MOISTURE_FREQ = 0.0007;
const MOISTURE_DETAIL = 0.2;
const TEMP_FREQ = 0.0005;
const TEMP_DETAIL = 0.18;
const CORRUPTION_FREQ = 0.0035;
const CORRUPTION_DETAIL = 0.22;
const PASS_FREQ = 0.0011;
const PASS_DETAIL = 0.2;

// --- Seeded field registry ------------------------------------------------------
//
// The fields are rebuilt whenever the world seed changes (New Game rolls a
// fresh seed; loading a save re-keys to the save's seed). `ensureFields()`
// guards every sample, so no system can ever read a field from a stale seed.

let seedKey: string | null = null;
let heightNoise!: SimplexNoise;
let moistureNoise!: SimplexNoise;
let tempNoise!: SimplexNoise;
let corruptionNoise!: SimplexNoise;
// Milestone 6 fields: winding rivers, their fords, and mountain passes.
let riverNoise!: SimplexNoise;
let riverWarpNoise!: SimplexNoise;
let fordNoise!: SimplexNoise;
let passNoise!: SimplexNoise;

/** Rebuild the eight fields if the registry's seed changed since last call. */
function ensureFields(): void {
  const seed = getWorldSeed();
  if (seed === seedKey) return;
  seedKey = seed;
  heightNoise = new SimplexNoise(`${seed}-height`);
  moistureNoise = new SimplexNoise(`${seed}-moisture`);
  tempNoise = new SimplexNoise(`${seed}-temp`);
  corruptionNoise = new SimplexNoise(`${seed}-veil`);
  riverNoise = new SimplexNoise(`${seed}-rivers`);
  riverWarpNoise = new SimplexNoise(`${seed}-riverwarp`);
  fordNoise = new SimplexNoise(`${seed}-fords`);
  passNoise = new SimplexNoise(`${seed}-passes`);
}

// Build the default world's fields once at module load (pure, SSR-safe).
ensureFields();

/** Two-octave helper: a base frequency plus a finer detail octave. */
function fbm(n: SimplexNoise, x: number, z: number, freq: number, detail: number): number {
  return n.noise2D(x * freq, z * freq) * 0.72 + n.noise2D(x * freq * 2.7, z * freq * 2.7) * detail;
}

/** Sample normalized height noise in the range [-1, 1]. */
export function sampleHeight(x: number, z: number): number {
  ensureFields();
  return fbm(heightNoise, x, z, HEIGHT_FREQ, HEIGHT_DETAIL);
}

/** Sample normalized moisture noise in the range [-1, 1] (wetter = higher). */
export function sampleMoisture(x: number, z: number): number {
  ensureFields();
  return fbm(moistureNoise, x + 913, z - 457, MOISTURE_FREQ, MOISTURE_DETAIL);
}

/** Sample normalized temperature noise in the range [-1, 1] (hot = higher). */
export function sampleTemperature(x: number, z: number): number {
  ensureFields();
  return fbm(tempNoise, x - 611, z + 289, TEMP_FREQ, TEMP_DETAIL);
}

/**
 * Sample the Veil-corruption field in [-1, 1]. Rare by design: the biome solver
 * only treats values above ~0.5 as corrupted ground, so Veil pockets stay
 * sparse, unnatural scars in the natural world.
 */
export function sampleCorruption(x: number, z: number): number {
  ensureFields();
  return fbm(corruptionNoise, x + 377, z + 811, CORRUPTION_FREQ, CORRUPTION_DETAIL);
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
  ensureFields();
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
  ensureFields();
  return fbm(fordNoise, x - 733, z + 419, 0.008, 0.18);
}

/**
 * Mountain-pass field in [-1, 1]: high values carve walkable corridors through
 * the impassable mountain biome, so ranges read as walls with rare passes.
 */
export function sampleMountainPass(x: number, z: number): number {
  ensureFields();
  return fbm(passNoise, x + 197, z - 631, PASS_FREQ, PASS_DETAIL);
}

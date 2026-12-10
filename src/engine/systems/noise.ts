import SimplexNoise from "simplex-noise";

/** Shared 2D value-noise generator for terrain / biome generation. */
export const noise = new SimplexNoise();

/** Sample normalized height noise in the range [-1, 1]. */
export function sampleHeight(x: number, z: number): number {
  return noise.noise2D(x * 0.02, z * 0.02);
}

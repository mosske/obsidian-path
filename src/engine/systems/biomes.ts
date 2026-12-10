/** Biome definitions used by terrain / fog-of-war generation. */
export interface BiomeDef {
  key: string;
  name: string;
  color: string;
}

/**
 * Ordered biome table. Colors are muted, dark tones to match the obsidian mood;
 * they double as the palette the terrain renderer paints each tile with.
 */
export const BIOMES: Record<string, BiomeDef> = {
  obsidian: { key: "obsidian", name: "Obsidian Wastes", color: "#16161b" },
  ember: { key: "ember", name: "Ember Hollow", color: "#2e1713" },
  frost: { key: "frost", name: "Frostreach", color: "#20323f" },
};

export function getBiome(key: string): BiomeDef | undefined {
  return BIOMES[key];
}

/**
 * Map a normalized height-noise value in [-1, 1] to a biome key.
 * The thresholds define the terrain bands; tune them to shape the world.
 */
export function heightToBiome(value: number): keyof typeof BIOMES {
  if (value < -0.35) return "frost"; // cold highlands
  if (value > 0.45) return "ember"; // hot deep hollows
  return "obsidian"; // mid obsidian wastes
}

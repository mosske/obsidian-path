import type { ItemKind, ItemDef } from "../items/item";
import type { BuildSnapshot } from "../systems/saveManager";

/** Structural view of the run's inventory needed to serialize a build snapshot. */
export interface BuildReader {
  /** Equipped slot -> item flavor key (null when empty). */
  equipped: Record<ItemKind, string | null>;
  /** Find an owned item template by its flavor key. */
  find(key: string): ItemDef | undefined;
  /** Consumable inventory contents as templates. */
  consumables(): readonly ItemDef[];
}

/** Count item templates by flavor key (for the consumable inventory). */
function countByFlavor(items: readonly ItemDef[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const it of items) counts[it.key] = (counts[it.key] ?? 0) + 1;
  return counts;
}

/** Build a serializable BuildSnapshot from the run's inventory + equipment + depth band. */
export function captureBuild(inv: BuildReader, band: number): BuildSnapshot {
  const weaponRarity = inv.equipped.weapon ? inv.find(inv.equipped.weapon)?.rarity : "common";
  return {
    weaponRarity: (weaponRarity ?? "common") as BuildSnapshot["weaponRarity"],
    equipped: {
      weapon: inv.equipped.weapon ?? "",
      armor: inv.equipped.armor ?? "",
    },
    consumables: countByFlavor(inv.consumables()),
    depthBand: Math.max(0, Math.floor(band)),
  };
}

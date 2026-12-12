/**
 * Item / loot model.
 *
 * This is the placeholder-data layer for the inventory system — stable, typed
 * definitions that drive both drop rolls and the React panel's procedural art.
 * Final pixel-art sprite sheets will replace the `color` field later; nothing
 * here depends on texture assets so it type-checks and runs standalone.
 *
 * Beyond the plain physical attributes (`stats`: attack/defense/vitality),
 * equippable items can also carry `bonuses` (see ItemBonuses in stats.ts):
 * flat base-stat additions and/or flat derived-ability additions that apply
 * WHILE EQUIPPED. Example from the design doc: an "Ogre Sword" might grant
 * +3 Strength AND +2 Melee Power — the stat feeds the derivations, the
 * derived bonus stacks on top.
 */
import type { ConsumableBuff, ItemBonuses, RoleKey } from "../gameState/stats";

export type Rarity = "common" | "uncommon" | "rare" | "legendary";

/** Placeholder tint per rarity (final art uses bespoke sprites). */
export const RARITY_COLORS: Record<Rarity, string> = {
  common: "#8a8f98",
  uncommon: "#3fb950",
  rare: "#4fa3ff",
  legendary: "#e6b800",
};

/**
 * Equipment / consumable categories. The paper-doll slots (helm, clothing,
 * bag, pouch) join weapon + armor so the character sheet can show the full
 * loadout: gear on the body, bags on the back/hip, weapon in hand.
 */
export type ItemKind = "weapon" | "armor" | "helm" | "clothing" | "bag" | "pouch" | "consumable";

export const ITEM_KINDS: readonly ItemKind[] = [
  "weapon",
  "armor",
  "helm",
  "clothing",
  "bag",
  "pouch",
  "consumable",
];

/** Equipable stat contributions (weapons add attack, armor adds defense/vitality). */
export interface EquipmentStats {
  attack?: number;
  defense?: number;
  vitality?: number;
}

/**
 * Effect applied when a consumable is used. A consumable can restore vitality,
 * grant a temporary buff (food/drink/potions), or both — e.g. Roast Meat heals
 * 1 AND grants +1 Strength for a minute.
 */
export interface ConsumableEffect {
  /** Vitality restored on use (capped at the player's max). */
  heal?: number;
  /** Temporary buff granted on use (expires after durationMs; see stats.ts). */
  buff?: ConsumableBuff;
}

/**
 * Point-light emission granted by an item while equipped (Lighting Phase B).
 * The scene reads this off the player's equipped weapon to drive a torch /
 * fire-sword glow — equipment IS the light source, so swapping gear swaps the
 * light with it (no separate event wiring needed).
 */
export interface ItemLight {
  /** Hex color (0xRRGGBB) the light blends onto the world. */
  color: number;
  /** Light reach in px before falloff. */
  radius: number;
  /** Blend strength 0..1 (default 1). Fire-swords read well around 0.8–1. */
  intensity?: number;
  /** Flame flicker; omit for steady magical glows (staves, enchanted blades). */
  flicker?: { amplitude: number; speed: number };
}

/**
 * The visual + behavioral flavor of a ranged shot (Milestone 4, §2h). The scene
 * tweens a glowing projectile of this color from hero to target and applies the
 * weapon's damage on impact; `kind` picks the motion/after-effect:
 *  - `arrow`     — fast, plain, single-target.
 *  - `magic`     — arcane bolt, single-target.
 *  - `fire`      — burning ember, single-target.
 *  - `lightning` — very fast; on impact it CHAINS to a nearby foe for half damage.
 * Ammo is unlimited by design — there is no ammo counter anywhere in the model.
 */
export interface ProjectileFlavor {
  kind: "arrow" | "magic" | "fire" | "lightning";
  /** Hex color (0xRRGGBB) of the projectile core + glow. */
  color: number;
  /** Travel speed in px/s (higher = snappier shot). Default ~560. */
  speed?: number;
}

export interface ItemDef {
  key: string;
  name: string;
  kind: ItemKind;
  rarity: Rarity;
  value: number; // score / gold-ish worth, used for sorting + sell hints later
  stats?: EquipmentStats;
  effect?: ConsumableEffect;
  /** Point-light emission while equipped (fire-swords, staves, torches). */
  light?: ItemLight;
  /**
   * Stat/derived-ability bonuses granted while equipped (Phase 1). Bags and
   * pouches carry none — they are carried, not worn for power.
   */
  bonuses?: ItemBonuses;
  /**
   * Attack style (Milestone 4, §2h): "ranged" weapons fire a projectile at a
   * target within bow/spell range instead of swinging a melee arc. Undefined or
   * "melee" = the classic swing. Unlimited ammo by design.
   */
  attackKind?: "melee" | "ranged";
  /** Projectile flavor for ranged weapons (shot color/speed/kind). */
  projectile?: ProjectileFlavor;
  /** Placeholder procedural-art accent color (final pixel sheets replace this). */
  color: string;
}

export interface DropEntry {
  key: string;
  weight: number; // relative loot weight within the owning enemy's table
}

/** Stable item registry — one definition per loot template. */
export const ITEMS: Record<string, ItemDef> = {
  // --- Weapons -------------------------------------------------------------
  ember_shard_blade: {
    key: "ember_shard_blade",
    name: "Ember Shard Blade",
    kind: "weapon",
    rarity: "uncommon",
    value: 20,
    stats: { attack: 2 },
    // A shard of living ember: the blade itself burns faintly at night.
    light: { color: 0xff7a4d, radius: 95, intensity: 0.9, flicker: { amplitude: 0.14, speed: 7 } },
    color: "#d94f3d",
  },
  obsidian_edge: {
    key: "obsidian_edge",
    name: "Obsidian Edge",
    kind: "weapon",
    rarity: "rare",
    value: 45,
    stats: { attack: 3 },
    // Veil-touched glass: a steady, cold violet shimmer rather than a flame.
    light: { color: 0x8a5cf6, radius: 80, intensity: 0.55 },
    color: "#1e1e24",
  },
  frostbite_fang: {
    key: "frostbite_fang",
    name: "Frostbite Fang",
    kind: "weapon",
    rarity: "uncommon",
    value: 25,
    stats: { attack: 2 },
    light: { color: 0x9fc8e8, radius: 75, intensity: 0.5 },
    color: "#6b7280",
  },
  cultist_blade: {
    key: "cultist_blade",
    name: "Cultist Blade",
    kind: "weapon",
    rarity: "legendary",
    value: 90,
    stats: { attack: 4 },
    // Legendary Veil-forged steel: hungry violet flame.
    light: { color: 0xa06cff, radius: 120, intensity: 1, flicker: { amplitude: 0.18, speed: 5.5 } },
    color: "#8a5cf6",
  },
  // The design doc's showcase item: +3 Strength AND +2 Melee Power. The stat
  // feeds the derivations (STR also lifts Physical Resistance); the derived
  // bonus stacks on top — exactly how ItemBonuses is meant to read.
  ogre_sword: {
    key: "ogre_sword",
    name: "Ogre Sword",
    kind: "weapon",
    rarity: "rare",
    value: 60,
    stats: { attack: 3 },
    bonuses: { stats: { str: 3 }, derived: { meleePower: 2 } },
    color: "#c98a5a",
  },
  oak_longbow: {
    key: "oak_longbow",
    name: "Oak Longbow",
    kind: "weapon",
    rarity: "uncommon",
    value: 30,
    stats: { attack: 2 },
    bonuses: { stats: { dex: 2 }, derived: { rangedPower: 2 } },
    // The ranger's opener: looses plain arrows at range (unlimited quiver).
    attackKind: "ranged",
    projectile: { kind: "arrow", color: 0xe8d9b0, speed: 720 },
    color: "#5b3a29",
  },
  moonlit_bow: {
    key: "moonlit_bow",
    name: "Moonlit Bow",
    kind: "weapon",
    rarity: "rare",
    value: 55,
    stats: { attack: 3 },
    bonuses: { stats: { dex: 3 }, derived: { rangedPower: 3 } },
    // Cold moonlight nocked into every arrow — a pale arcane trail.
    light: { color: 0x9fd8ff, radius: 70, intensity: 0.5 },
    attackKind: "ranged",
    projectile: { kind: "magic", color: 0x9fd8ff, speed: 780 },
    color: "#bfe3ff",
  },
  ember_staff: {
    key: "ember_staff",
    name: "Ember Staff",
    kind: "weapon",
    rarity: "rare",
    value: 60,
    stats: { attack: 3 },
    bonuses: { stats: { int: 3 }, derived: { spellPower: 2 } },
    // Hurls burning embers; the staff-tip smoulders as it charges each shot.
    light: { color: 0xff7a4d, radius: 100, intensity: 0.85, flicker: { amplitude: 0.15, speed: 6.5 } },
    attackKind: "ranged",
    projectile: { kind: "fire", color: 0xff7a4d, speed: 520 },
    color: "#ff7a4d",
  },
  stormcaller: {
    key: "stormcaller",
    name: "Stormcaller",
    kind: "weapon",
    rarity: "legendary",
    value: 95,
    stats: { attack: 4 },
    bonuses: { stats: { int: 2, dex: 2 }, derived: { spellPower: 3 } },
    // A rod of trapped storm: each bolt arcs onward to a nearby foe.
    light: { color: 0xbfe8ff, radius: 110, intensity: 0.9, flicker: { amplitude: 0.2, speed: 9 } },
    attackKind: "ranged",
    projectile: { kind: "lightning", color: 0xbfe8ff, speed: 1200 },
    color: "#7ab8ff",
  },
  // Role-starter weapons: plain but flavored, so each role opens with gear that
  // hints at its stats (the staff nudges INT, the mace is simply heavy).
  gnarled_staff: {
    key: "gnarled_staff",
    name: "Gnarled Staff",
    kind: "weapon",
    rarity: "common",
    value: 8,
    stats: { attack: 1 },
    bonuses: { stats: { int: 1 } },
    // Apprentice staves cradle a faint warding glow — steady, not flickering.
    light: { color: 0xd8b46a, radius: 70, intensity: 0.45 },
    // The wizard's opener: a weak but reliable arcane bolt (unlimited mana).
    attackKind: "ranged",
    projectile: { kind: "magic", color: 0xd8b46a, speed: 560 },
    color: "#6e5a3a",
  },
  pilgrims_mace: {
    key: "pilgrims_mace",
    name: "Pilgrim's Mace",
    kind: "weapon",
    rarity: "common",
    value: 10,
    stats: { attack: 2 },
    color: "#8a8f98",
  },
  // The torch: the canonical light source for night exploration. Weak as a
  // weapon on purpose — its value is the 150px pool of warm flickering light.
  wanderers_torch: {
    key: "wanderers_torch",
    name: "Wanderer's Torch",
    kind: "weapon",
    rarity: "common",
    value: 6,
    stats: { attack: 1 },
    light: { color: 0xffa64d, radius: 150, intensity: 1, flicker: { amplitude: 0.16, speed: 8 } },
    color: "#e08a3c",
  },

  // --- Armor ---------------------------------------------------------------
  beast_hide: {
    key: "beast_hide",
    name: "Beast Hide",
    kind: "armor",
    rarity: "common",
    value: 10,
    stats: { defense: 1, vitality: 1 },
    color: "#5b3a29",
  },
  wraith_cloak: {
    key: "wraith_cloak",
    name: "Wraith Cloak",
    kind: "armor",
    rarity: "uncommon",
    value: 30,
    stats: { defense: 2 },
    color: "#2a1f3d",
  },
  frost_shard_armor: {
    key: "frost_shard_armor",
    name: "Frost Shard Guard",
    kind: "armor",
    rarity: "uncommon",
    value: 30,
    stats: { defense: 2 },
    color: "#8fb7c8",
  },
  cultist_robe: {
    key: "cultist_robe",
    name: "Cultist Robe",
    kind: "armor",
    rarity: "rare",
    value: 55,
    stats: { defense: 3, vitality: 2 },
    color: "#8a5cf6",
  },

  // --- Helm (paper-doll head slot) -------------------------------------------
  leather_cap: {
    key: "leather_cap",
    name: "Leather Cap",
    kind: "helm",
    rarity: "common",
    value: 6,
    stats: { defense: 1 },
    color: "#7a5230",
  },
  iron_helm: {
    key: "iron_helm",
    name: "Iron Helm",
    kind: "helm",
    rarity: "uncommon",
    value: 18,
    stats: { defense: 2 },
    bonuses: { stats: { con: 1 } },
    color: "#9aa0a8",
  },
  // The design doc's second showcase item: +3 Magical Resistance, flat on top
  // of whatever CON + INT already derive. Worn, not wielded.
  magic_helm: {
    key: "magic_helm",
    name: "Magic Helm",
    kind: "helm",
    rarity: "rare",
    value: 50,
    stats: { defense: 1 },
    bonuses: { derived: { magicalRes: 3 } },
    color: "#5b8dd9",
  },
  obsidian_diadem: {
    key: "obsidian_diadem",
    name: "Obsidian Diadem",
    kind: "helm",
    rarity: "legendary",
    value: 95,
    stats: { defense: 1, vitality: 1 },
    bonuses: { stats: { int: 2 }, derived: { magicalRes: 2, spellPower: 1 } },
    color: "#1e1e24",
  },

  // --- Clothing (paper-doll torso slot, worn under/over armor) ---------------
  traveler_clothes: {
    key: "traveler_clothes",
    name: "Traveler's Clothes",
    kind: "clothing",
    rarity: "common",
    value: 5,
    stats: { defense: 1 },
    color: "#6e6250",
  },
  hunters_poncho: {
    key: "hunters_poncho",
    name: "Hunter's Poncho",
    kind: "clothing",
    rarity: "uncommon",
    value: 16,
    stats: { defense: 2 },
    bonuses: { stats: { dex: 1 } },
    color: "#3f5b3f",
  },

  // --- Bag / Pouch (paper-doll carry slots) ----------------------------------
  // Carried, not worn for power: no bonuses (see ItemDef.bonuses). They give
  // the doll a back/hip silhouette and will gate loot capacity in Phase 2.
  leather_satchel: {
    key: "leather_satchel",
    name: "Leather Satchel",
    kind: "bag",
    rarity: "common",
    value: 8,
    color: "#8a6a4a",
  },
  wanderers_pack: {
    key: "wanderers_pack",
    name: "Wanderer's Pack",
    kind: "bag",
    rarity: "uncommon",
    value: 18,
    color: "#5b3a29",
  },
  coin_pouch: {
    key: "coin_pouch",
    name: "Coin Pouch",
    kind: "pouch",
    rarity: "common",
    value: 5,
    color: "#c9a227",
  },
  herb_pouch: {
    key: "herb_pouch",
    name: "Herb Pouch",
    kind: "pouch",
    rarity: "uncommon",
    value: 10,
    color: "#4a7a4a",
  },

  // --- Consumables ---------------------------------------------------------
  ember_tonic: {
    key: "ember_tonic",
    name: "Ember Tonic",
    kind: "consumable",
    rarity: "common",
    value: 5,
    effect: { heal: 1 },
    color: "#d94f3d",
  },
  soul_salve: {
    key: "soul_salve",
    name: "Soul Salve",
    kind: "consumable",
    rarity: "uncommon",
    value: 12,
    effect: { heal: 2 },
    color: "#6b7280",
  },
  frost_brew: {
    key: "frost_brew",
    name: "Frost Brew",
    kind: "consumable",
    rarity: "uncommon",
    value: 12,
    effect: { heal: 2 },
    color: "#8fb7c8",
  },

  // Food & draughts — heal and/or grant a temporary buff (see ConsumableBuff
  // in stats.ts). Buffs fold into the same ItemBonuses shape as equipment, so a
  // +1 STR meal lifts Melee/Range Power and Physical Resistance while it lasts.
  roast_meat: {
    key: "roast_meat",
    name: "Roast Meat",
    kind: "consumable",
    rarity: "common",
    value: 4,
    effect: {
      heal: 1,
      buff: { label: "+1 Strength (60s)", target: "str", amount: 1, durationMs: 60_000 },
    },
    color: "#b06a3a",
  },
  hearty_stew: {
    key: "hearty_stew",
    name: "Hearty Stew",
    kind: "consumable",
    rarity: "uncommon",
    value: 10,
    effect: {
      heal: 2,
      buff: { label: "+1 Constitution (90s)", target: "con", amount: 1, durationMs: 90_000 },
    },
    color: "#d98a3d",
  },
  swiftroot_tea: {
    key: "swiftroot_tea",
    name: "Swiftroot Tea",
    kind: "consumable",
    rarity: "common",
    value: 6,
    effect: {
      buff: { label: "+1 Dexterity (60s)", target: "dex", amount: 1, durationMs: 60_000 },
    },
    color: "#7aa86b",
  },
  silver_mead: {
    key: "silver_mead",
    name: "Silver Mead",
    kind: "consumable",
    rarity: "uncommon",
    value: 10,
    effect: {
      buff: { label: "+2 Charisma (90s)", target: "chr", amount: 2, durationMs: 90_000 },
    },
    color: "#c0c0c8",
  },
  // A derived-ability buff: wards the mind against the Veil's magic for a while.
  veil_ward_draught: {
    key: "veil_ward_draught",
    name: "Veil Ward Draught",
    kind: "consumable",
    rarity: "rare",
    value: 20,
    effect: {
      buff: { label: "+3 Magical Resistance (90s)", target: "magicalRes", amount: 3, durationMs: 90_000 },
    },
    color: "#8a5cf6",
  },
};

/**
 * Starting loadout per role — handed out once at character creation so each
 * role descends with gear that matches its fantasy (keys must exist in ITEMS).
 * Inventory dedupes by key, so this is one template each: a mace, a hide, a
 * meal. Commerce (Phase 2) will sell the rest.
 */
export const STARTING_GEAR: Record<RoleKey, readonly string[]> = {
  warrior: ["pilgrims_mace", "beast_hide", "leather_cap", "roast_meat"],
  ranger: ["oak_longbow", "traveler_clothes", "leather_cap", "swiftroot_tea"],
  wizard: ["gnarled_staff", "traveler_clothes", "coin_pouch", "soul_salve"],
  paladin: ["pilgrims_mace", "beast_hide", "iron_helm", "hearty_stew"],
  rogue: ["ember_shard_blade", "traveler_clothes", "leather_satchel", "roast_meat"],
};

/**
 * Loot tables keyed by enemy flavor (see ENEMY_TYPES). Weights are relative and
 * need not sum to a fixed total — pick() normalizes them. Deeper floors bias the
 * tougher half of each pool, so these same tables feed both shallow packs and
 * endgame brutes/cultists.
 */
export const DROPS: Record<string, DropEntry[]> = {
  wraith: [
    { key: "soul_salve", weight: 50 },
    { key: "wraith_cloak", weight: 30 },
    { key: "silver_mead", weight: 20 },
  ],
  imp: [
    { key: "ember_tonic", weight: 45 },
    { key: "ember_shard_blade", weight: 25 },
    { key: "swiftroot_tea", weight: 20 },
    { key: "wanderers_pack", weight: 10 },
    { key: "ember_staff", weight: 8 },
  ],
  frostWight: [
    { key: "frost_brew", weight: 40 },
    { key: "frost_shard_armor", weight: 25 },
    { key: "hearty_stew", weight: 20 },
    { key: "herb_pouch", weight: 15 },
  ],
  boar: [
    { key: "beast_hide", weight: 40 },
    { key: "roast_meat", weight: 25 },
    { key: "leather_cap", weight: 15 },
    { key: "coin_pouch", weight: 10 },
    { key: "hunters_poncho", weight: 10 },
  ],
  wolf: [
    { key: "beast_hide", weight: 40 },
    { key: "roast_meat", weight: 30 },
    { key: "traveler_clothes", weight: 20 },
    { key: "ember_tonic", weight: 10 },
    { key: "moonlit_bow", weight: 8 },
  ],
  brute: [
    { key: "obsidian_edge", weight: 35 },
    { key: "cultist_blade", weight: 20 },
    { key: "beast_hide", weight: 15 },
    { key: "hearty_stew", weight: 15 },
    { key: "iron_helm", weight: 10 },
    { key: "leather_satchel", weight: 5 },
  ],
  cultist: [
    { key: "cultist_robe", weight: 30 },
    { key: "cultist_blade", weight: 25 },
    { key: "soul_salve", weight: 15 },
    { key: "obsidian_diadem", weight: 15 },
    { key: "veil_ward_draught", weight: 15 },
  ],
};

/** Weighted random pick from a drop table (returns the chosen item's key). */
export function rollDrop(entries: DropEntry[]): string | undefined {
  if (!entries.length) return undefined;
  const total = entries.reduce((s, e) => s + e.weight, 0);
  let r = Math.random() * total;
  for (const e of entries) {
    r -= e.weight;
    if (r <= 0) return e.key;
  }
  return entries[entries.length - 1].key;
}

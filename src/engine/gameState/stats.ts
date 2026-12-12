/**
 * Character stats — the Phase 1 stats model.
 *
 * Five base attributes (STR/DEX/INT/CON/CHR) drive six derived abilities using
 * the agreed combos:
 *
 *   Melee Power         = STR + DEX
 *   Range Power         = STR + DEX
 *   Perception          = INT + DEX
 *   Spell Power         = INT + DEX + CON
 *   Physical Resistance = CON + STR
 *   Magical Resistance  = CON + INT
 *
 * Charisma is a pure communication stat with no derived-ability combo (yet):
 * it feeds discounts, parley/charm checks, friendly-monster rolls, and reward
 * quality directly (see merchantDiscount()/charismaCheck() below). Charm-style
 * spells and serf-followers are Phase 2+ hooks that read `chr` the same way.
 *
 * Items contribute two kinds of bonuses while equipped (see ItemBonuses):
 *  - `stats`:   flat additions to base attributes (e.g. "+3 Strength") — these
 *               feed through the derivations above, so an Ogre Sword that adds
 *               +3 STR also lifts Melee/Range Power and Physical Resistance.
 *  - `derived`: flat additions to derived abilities ON TOP of the stat-driven
 *               values (e.g. "+2 Melee Power" — the user-facing example from
 *               the design doc).
 *
 * Pure data + math: no Phaser, no React, no store imports. Everything here is
 * a plain function so it can be unit-tested and reused by enemies later
 * (Phase 3 will give enemies the same stat-sheet treatment).
 */

/** The five base attributes. */
export interface BaseStats {
  /** Strength — raw damage, carrying, physical feats. */
  str: number;
  /** Dexterity — speed, dodging, precision, ranged weapons. */
  dex: number;
  /** Intelligence — spellcraft, perception, magic resistance. */
  int: number;
  /** Constitution — health, physical hardiness (poisons, gases, cold). */
  con: number;
  /** Charisma — communication: discounts, parley, charm, follow/serf rolls. */
  chr: number;
}

/** The six abilities derived from base stats (+ flat item bonuses). */
export interface DerivedAbilities {
  /** STR + DEX — melee damage output. */
  meleePower: number;
  /** STR + DEX — ranged weapon damage (bows/crossbows/slings/throwing). */
  rangedPower: number;
  /** INT + DEX — awareness: spotting loot, traps, weak points. */
  perception: number;
  /** INT + DEX + CON — spell strength, shield/heal potency. */
  spellPower: number;
  /** CON + STR — mitigation against physical damage (poison, gas, bites). */
  physicalRes: number;
  /** CON + INT — mitigation against magical damage (spells, curses). */
  magicalRes: number;
}

/** All stats start at a neutral 5; growth comes from gear (and later, levels). */
export const BASE_STATS: BaseStats = { str: 5, dex: 5, int: 5, con: 5, chr: 5 };

/**
 * Derive the six abilities from a base stat block using the locked-in combos.
 * Pure function — item bonuses are folded in by `computeStats` instead.
 */
export function deriveAbilities(base: BaseStats): DerivedAbilities {
  return {
    meleePower: base.str + base.dex,
    rangedPower: base.str + base.dex,
    perception: base.int + base.dex,
    spellPower: base.int + base.dex + base.con,
    physicalRes: base.con + base.str,
    magicalRes: base.con + base.int,
  };
}

/** Flat stat/derived bonuses an item grants while equipped. */
export interface ItemBonuses {
  /** Flat additions to base attributes while equipped (e.g. { str: 3 }). */
  stats?: Partial<BaseStats>;
  /** Flat additions to derived abilities while equipped (e.g. { meleePower: 2 }). */
  derived?: Partial<DerivedAbilities>;
}

/** Empty bonuses (a bag/pouch carries no combat stats). */
export const NO_BONUSES: ItemBonuses = {};

/** Sum two stat blocks (missing fields treated as 0). */
export function addBaseStats(a: BaseStats, b: Partial<BaseStats>): BaseStats {
  return {
    str: a.str + (b.str ?? 0),
    dex: a.dex + (b.dex ?? 0),
    int: a.int + (b.int ?? 0),
    con: a.con + (b.con ?? 0),
    chr: a.chr + (b.chr ?? 0),
  };
}

/** Sum two derived blocks (missing fields treated as 0). */
export function addDerived(a: DerivedAbilities, b: Partial<DerivedAbilities>): DerivedAbilities {
  return {
    meleePower: a.meleePower + (b.meleePower ?? 0),
    rangedPower: a.rangedPower + (b.rangedPower ?? 0),
    perception: a.perception + (b.perception ?? 0),
    spellPower: a.spellPower + (b.spellPower ?? 0),
    physicalRes: a.physicalRes + (b.physicalRes ?? 0),
    magicalRes: a.magicalRes + (b.magicalRes ?? 0),
  };
}

/** Merge several item bonus blocks into one (sums every field). */
export function mergeBonuses(list: readonly ItemBonuses[]): ItemBonuses {
  const stats: Partial<BaseStats> = {};
  const derived: Partial<DerivedAbilities> = {};
  let hasStats = false;
  let hasDerived = false;
  for (const b of list) {
    if (b.stats) {
      hasStats = true;
      stats.str = (stats.str ?? 0) + (b.stats.str ?? 0);
      stats.dex = (stats.dex ?? 0) + (b.stats.dex ?? 0);
      stats.int = (stats.int ?? 0) + (b.stats.int ?? 0);
      stats.con = (stats.con ?? 0) + (b.stats.con ?? 0);
      stats.chr = (stats.chr ?? 0) + (b.stats.chr ?? 0);
    }
    if (b.derived) {
      hasDerived = true;
      derived.meleePower = (derived.meleePower ?? 0) + (b.derived.meleePower ?? 0);
      derived.rangedPower = (derived.rangedPower ?? 0) + (b.derived.rangedPower ?? 0);
      derived.perception = (derived.perception ?? 0) + (b.derived.perception ?? 0);
      derived.spellPower = (derived.spellPower ?? 0) + (b.derived.spellPower ?? 0);
      derived.physicalRes = (derived.physicalRes ?? 0) + (b.derived.physicalRes ?? 0);
      derived.magicalRes = (derived.magicalRes ?? 0) + (b.derived.magicalRes ?? 0);
    }
  }
  const out: ItemBonuses = {};
  if (hasStats) out.stats = stats;
  if (hasDerived) out.derived = derived;
  return out;
}

/** A fully-resolved stat block: totals + derived abilities + the item bonuses that produced them. */
export interface TotalStats {
  /** Base attributes INCLUDING item stat bonuses. */
  base: BaseStats;
  /** Derived abilities: stat-driven values PLUS flat item derived bonuses. */
  derived: DerivedAbilities;
  /** The item bonuses that were folded in (for the character sheet's +N readouts). */
  bonuses: ItemBonuses;
}

/**
 * Resolve a character's full stat block: base attributes + equipped item
 * bonuses → derived abilities (stat-driven) + flat item derived bonuses.
 */
export function computeStats(base: BaseStats, bonuses: ItemBonuses): TotalStats {
  const totalBase = addBaseStats(base, bonuses.stats ?? {});
  const statDerived = deriveAbilities(totalBase);
  return {
    base: totalBase,
    derived: addDerived(statDerived, bonuses.derived ?? {}),
    bonuses,
  };
}

/**
 * Fraction of incoming damage mitigated by a resistance score: 2% per point,
 * capped at 60% so resistance never makes the player fully invulnerable.
 * (physicalRes 10 = 20% mitigation at the neutral baseline.)
 */
export function resistanceMitigation(res: number): number {
  return Math.min(0.6, Math.max(0, res) * 0.02);
}

/**
 * Bonus melee damage granted by Melee Power: +1 damage per 6 points, so the
 * neutral baseline (10) adds +1 and a strength build pulls well ahead.
 */
export function meleeDamageBonus(meleePower: number): number {
  return Math.max(0, Math.floor(meleePower / 6));
}

/**
 * Bonus ranged damage granted by Range Power (Milestone 4, §2h): mirrors
 * `meleeDamageBonus` so a STR/DEX build shoots as hard as it swings (+1 damage
 * per 6 points, neutral baseline 10 => +1). Consumed by the scene's projectile
 * attacks alongside the equipped weapon's flat `stats.attack`.
 */
export function rangedDamageBonus(rangedPower: number): number {
  return Math.max(0, Math.floor(rangedPower / 6));
}

/**
 * Movement speed multiplier from Dexterity: ±2% per point away from the
 * neutral baseline of 5 (so DEX 10 = +10% speed, DEX 1 = -8%).
 */
export function speedMultiplier(dex: number): number {
  return Math.max(0.5, 1 + (dex - BASE_STATS.dex) * 0.02);
}

/**
 * Dodge cooldown in ms from Dexterity: 15ms faster per point above baseline,
 * floored at 300ms so dodging stays a deliberate resource.
 */
export function dodgeCooldownMs(dex: number): number {
  return Math.max(300, 650 - (dex - BASE_STATS.dex) * 15);
}

/**
 * Max vitality from Constitution: +1 heart per 2 points above the neutral
 * baseline of 5 (floored at 1 so a curse can never zero the player out).
 */
export function maxVitalityFromCon(con: number): number {
  return Math.max(1, 3 + Math.floor((con - BASE_STATS.con) / 2));
}

// ---------------------------------------------------------------------------
// Charisma — the communication stat. It has no derived-ability combo; its
// effects are direct checks consumed by commerce, parley, and charm systems
// (Phase 2+). These helpers are the single source of truth for those rolls so
// every system scales off CHR the same way.
// ---------------------------------------------------------------------------

/**
 * Merchant discount from Charisma: −1% per point above the neutral baseline
 * of 5, clamped to [0%, 25%]. CHA 5 = list price, CHA 10 = 5% off, CHA 30 =
 * the 25% cap (a legendary silver-tongue).
 */
export function merchantDiscount(chr: number): number {
  return Math.min(0.25, Math.max(0, (chr - BASE_STATS.chr) * 0.01));
}

/**
 * A Charisma check: d20 + CHR modifier (±1 per 2 points off the neutral
 * baseline of 5) against a difficulty class. Used for parley with intelligent
 * humanoids, charm/serf attempts, mini-boss quest offers, and "friendly
 * monster" rolls. Pass a custom `roll` for deterministic tests.
 */
export function charismaCheck(chr: number, dc: number, roll: () => number = Math.random): boolean {
  const modifier = Math.floor((chr - BASE_STATS.chr) / 2);
  return Math.floor(roll() * 20) + 1 + modifier >= dc;
}

/** Damage flavor — which resistance mitigates a hit. Phase 2 adds more kinds. */
export type DamageType = "physical" | "magical";

// ---------------------------------------------------------------------------
// Starting roles — chosen once at character creation; they set the starting
// base-stat spread (each role's stats sum to the neutral baseline of 25, so
// roles trade strengths instead of granting free points).
// ---------------------------------------------------------------------------

/** The selectable starting roles. */
export type RoleKey = "warrior" | "ranger" | "wizard" | "paladin" | "rogue";

export const ROLE_KEYS: readonly RoleKey[] = ["warrior", "ranger", "wizard", "paladin", "rogue"];

/** A starting role: identity + the base-stat spread it grants. */
export interface RoleDef {
  key: RoleKey;
  /** Display name shown on the creation cards and character sheet. */
  name: string;
  /** One-line flavor text for the creation screen. */
  blurb: string;
  /** Starting base attributes (sum to 25, the neutral baseline). */
  base: BaseStats;
}

/** The role table. Sum of each role's stats is 25 — same as the flat baseline. */
export const ROLES: Record<RoleKey, RoleDef> = {
  warrior: {
    key: "warrior",
    name: "Warrior",
    blurb: "A frontline blade forged in the obsidian wars. Raw power, heavy steps.",
    base: { str: 8, dex: 4, int: 3, con: 6, chr: 4 },
  },
  ranger: {
    key: "ranger",
    name: "Ranger",
    blurb: "Reads the terrain like a grimoire. Quick hands, keener eye.",
    base: { str: 4, dex: 8, int: 4, con: 3, chr: 6 },
  },
  wizard: {
    key: "wizard",
    name: "Wizard",
    blurb: "Traded the academy for the descent. Magic hangs in the air around them.",
    base: { str: 3, dex: 4, int: 8, con: 4, chr: 6 },
  },
  paladin: {
    key: "paladin",
    name: "Paladin",
    blurb: "An oathbound guardian whose faith doubles as armor.",
    base: { str: 6, dex: 3, int: 5, con: 6, chr: 5 },
  },
  rogue: {
    key: "rogue",
    name: "Rogue",
    blurb: "Strikes from the blind spot. Fast, precise, and hard to pin down.",
    base: { str: 4, dex: 7, int: 4, con: 4, chr: 6 },
  },
};

// ---------------------------------------------------------------------------
// Experience, levels, and attribute points.
//
// Kills (and a few milestone tasks) grant XP; every level grants a flat grant
// of spendable attribute points. The curve is triangular so early levels come
// fast and later ones ask for real hunting: level L needs 25·(L-1)·L/2 XP.
// ---------------------------------------------------------------------------

/** Attribute points granted for every level gained. */
export const POINTS_PER_LEVEL = 2;

/** Cumulative XP required to REACH `level` (level 1 = 0). */
export function xpForLevel(level: number): number {
  const l = Math.max(1, Math.floor(level));
  return (25 * (l - 1) * l) / 2;
}

/** Highest level whose threshold the XP total has reached (capped at 99). */
export function levelFromXp(total: number): number {
  let l = 1;
  while (l < 99 && xpForLevel(l + 1) <= total) l++;
  return l;
}

/** Level + progress-within-level readout for HUD/character-sheet bars. */
export function xpProgress(total: number): { level: number; into: number; needed: number } {
  const level = levelFromXp(total);
  const into = total - xpForLevel(level);
  const needed = xpForLevel(level + 1) - xpForLevel(level);
  return { level, into, needed };
}

// ---------------------------------------------------------------------------
// Temporary buffs (food / drinks / potions). A buff targets ONE attribute or
// derived ability for a duration; `applyBuffToBonuses` folds it into the same
// ItemBonuses shape the equipment pipeline already understands, so buffed
// stats flow through the normal derivations (a +2 CON buff lifts both
// vitality-adjacent resistances, exactly like wearing gear that grants +2 CON).
// ---------------------------------------------------------------------------

/** Anything a buff can boost: one of the four base attributes or a derived ability. */
export type BuffTarget = keyof BaseStats | keyof DerivedAbilities;

/** The five base attribute keys (used to tell base vs. derived buff targets). */
export const BASE_STAT_KEYS: readonly (keyof BaseStats)[] = ["str", "dex", "int", "con", "chr"];

/** True when `target` names a base attribute (vs. a derived ability). */
export function isBaseStatKey(target: BuffTarget): target is keyof BaseStats {
  return (BASE_STAT_KEYS as readonly string[]).includes(target);
}

/** A temporary buff carried by a consumable (or applied by another source). */
export interface ConsumableBuff {
  /** Short display label, e.g. "+2 Strength (60s)". */
  label: string;
  /** Attribute or ability the buff boosts. */
  target: BuffTarget;
  /** Flat amount added while the buff is active. */
  amount: number;
  /** How long the buff lasts, in milliseconds. */
  durationMs: number;
}

/** Fold one active buff into an ItemBonuses block (mutates nothing; returns new). */
export function applyBuffToBonuses(into: ItemBonuses, buff: ConsumableBuff): ItemBonuses {
  // Local (non-optional) copies: ItemBonuses.stats/derived are optional on the
  // interface, so index-assigning through `out.stats` would read as possibly
  // undefined. Build plain records here and wrap once at the end.
  const stats: Partial<BaseStats> = { ...(into.stats ?? {}) };
  const derived: Partial<DerivedAbilities> = { ...(into.derived ?? {}) };
  if (isBaseStatKey(buff.target)) {
    stats[buff.target] = (stats[buff.target] ?? 0) + buff.amount;
  } else {
    derived[buff.target] = (derived[buff.target] ?? 0) + buff.amount;
  }
  return { stats, derived };
}
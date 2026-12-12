/**
 * Character sheet state — the player's persistent identity, progression, and
 * knowledge. This is the meta-progressive layer that survives runs (unlike the
 * per-run inventory):
 *
 *  1. **Identity** — name, sex (chosen ONCE at first launch, then permanently
 *     fixed), and appearance (hair/face/skin/facial-hair, swappable anytime).
 *  2. **Role + stats** — a starting role (Warrior/Ranger/Wizard/Paladin/Rogue)
 *     sets the base-stat spread; levels grant spendable attribute points.
 *  3. **Progression** — XP from kills/quests levels the character up; each
 *     level grants POINTS_PER_LEVEL attribute points to spend on STR/DEX/INT/
 *     CON/CHR (see stats.ts for the derivation combos those stats feed).
 *  4. **Knowledge (basic)** — spells purchased from town wizards and potion
 *     recipes learned from ingredients. Deliberately simple data: a known
 *     spell/recipe is a key in a list; casting/crafting systems read these.
 *  5. **Wealth + buffs** — gold (commerce, Phase 2) and temporary consumable
 *     buffs (food/drink/potions) that fold into the same ItemBonuses shape the
 *     equipment pipeline uses, so a +2 CON meal lifts resistances exactly like
 *     wearing gear that grants +2 CON.
 *
 * Persistence: its own localStorage key (`obsidian-path.character.v1`), kept
 * separate from the run-slot saves so character identity survives slot
 * switching and descents. Same singleton + polling pattern as InventoryStore:
 * React reads `view`, the engine injects providers, and `onChange` lets the
 * scene re-bake the player sprite / re-apply stat-derived modifiers.
 *
 * Pure data + math: no Phaser, no React, no store cross-imports.
 */
import {
  BASE_STATS,
  POINTS_PER_LEVEL,
  ROLES,
  ROLE_KEYS,
  applyBuffToBonuses,
  computeStats,
  levelFromXp,
  mergeBonuses,
  xpForLevel,
  xpProgress,
  type BaseStats,
  type ConsumableBuff,
  type ItemBonuses,
  type RoleKey,
  type TotalStats,
} from "./stats";

/** Sex — chosen once at first launch, then fixed for the character's lifetime. */
export type Sex = "male" | "female";

/** Visual options rendered by both the in-game sprite and the paper doll. */
export interface Appearance {
  /** Fixed at first launch — never editable afterwards. */
  sex: Sex;
  /** Skin tone hex (#rrggbb) — index into SKIN_TONES. */
  skinTone: string;
  /** Hair style index (0 short, 1 long, 2 mohawk, 3 bald) — HAIR_STYLE_LABELS. */
  hairStyle: number;
  /** Hair color hex — index into HAIR_COLORS. */
  hairColor: string;
  /** Facial hair index (0 none, 1 mustache, 2 beard). Men only; ignored for women. */
  facialHair: number;
  /** Face variant index (0 calm, 1 grin, 2 stern) — eye/mouth/brow treatment. */
  face: number;
}

/** Curated swatch palettes (placeholder art; final pixel sheets key off these). */
export const SKIN_TONES: readonly string[] = ["#f2d1b3", "#e0ac69", "#c68642", "#8d5524", "#5c3a21"];
export const HAIR_COLORS: readonly string[] = ["#2b2b2b", "#5b3a29", "#b8860b", "#c0c0c8", "#8a5cf6", "#d94f3d"];
export const HAIR_STYLE_LABELS: readonly string[] = ["Short", "Long", "Mohawk", "Bald"];
export const FACE_LABELS: readonly string[] = ["Calm", "Grin", "Stern"];
export const FACIAL_HAIR_LABELS: readonly string[] = ["None", "Mustache", "Beard"];

/** Default look used before a sex is chosen (and as the sprite's fallback). */
export const DEFAULT_APPEARANCE: Appearance = {
  sex: "male",
  skinTone: SKIN_TONES[1],
  hairStyle: 0,
  hairColor: HAIR_COLORS[0],
  facialHair: 0,
  face: 0,
};

// ---------------------------------------------------------------------------
// Basic spell knowledge — purchased from town wizards (Phase 2 commerce).
// Deliberately data-only: `knownSpells` is a list of keys; a future casting
// system reads SpellDef + the character's Spell Power to resolve effects.
// ---------------------------------------------------------------------------

/** A learnable spell. `cost` is gold; `levelReq` gates purchase by level. */
export interface SpellDef {
  key: string;
  name: string;
  blurb: string;
  /** Gold price at the town wizard. */
  cost: number;
  /** Minimum character level required to learn it. */
  levelReq: number;
}

/** The basic spell catalog (town-wizard stock). Keep it small and readable. */
export const SPELLS: Record<string, SpellDef> = {
  mend: {
    key: "mend",
    name: "Mend",
    blurb: "Knits wounds with warm light. The first thing every apprentice learns.",
    cost: 25,
    levelReq: 1,
  },
  ember_bolt: {
    key: "ember_bolt",
    name: "Ember Bolt",
    blurb: "Hurls a searing shard of ember at a single foe.",
    cost: 30,
    levelReq: 1,
  },
  frost_nova: {
    key: "frost_nova",
    name: "Frost Nova",
    blurb: "A burst of rime that chills and staggers everything nearby.",
    cost: 45,
    levelReq: 3,
  },
  aegis: {
    key: "aegis",
    name: "Aegis",
    blurb: "A shimmering ward of still air that blunts the next blows.",
    cost: 60,
    levelReq: 5,
  },
};

// ---------------------------------------------------------------------------
// Basic potion recipes — enabling crafting from ingredients (Phase 2).
// A learned recipe lists its ingredient keys; a crafting station consumes
// them to brew the named consumable. Data-only, same as spells.
// ---------------------------------------------------------------------------

/** A learnable potion recipe. `cost` is gold paid to the alchemist for the formula. */
export interface RecipeDef {
  key: string;
  name: string;
  blurb: string;
  /** Ingredient keys consumed when brewing (Phase 2 inventory hooks). */
  ingredients: readonly string[];
  /** Gold price of the formula itself. */
  cost: number;
}

/** The basic recipe catalog. Keep it small and readable. */
export const RECIPES: Record<string, RecipeDef> = {
  healing_draft: {
    key: "healing_draft",
    name: "Healing Draft",
    blurb: "Brews an Ember Tonic from ember moss and clean water.",
    ingredients: ["ember_moss", "clean_water"],
    cost: 20,
  },
  vigor_broth: {
    key: "vigor_broth",
    name: "Vigor Broth",
    blurb: "A hearty broth that steadies the body after a hard fight.",
    ingredients: ["boar_meat", "wild_herbs"],
    cost: 30,
  },
  ironhide_oil: {
    key: "ironhide_oil",
    name: "Ironhide Oil",
    blurb: "Coats gear in a hide-hardening sheen — worn, not drunk.",
    ingredients: ["wolf_pelt", "rendered_fat"],
    cost: 40,
  },
};

/** A buff currently in effect, with its expiry timestamp (Date.now()-based). */
export interface ActiveBuff {
  buff: ConsumableBuff;
  /** Epoch ms after which the buff has expired. */
  expiresAt: number;
}

/** Starting gold granted to a freshly created character. */
export const STARTING_GOLD = 25;

const CHARACTER_KEY = "obsidian-path.character.v1";

/** Shape persisted to localStorage. */
interface CharacterSave {
  appearance: Appearance;
  base: BaseStats;
  name: string | null;
  role: RoleKey | null;
  gold: number;
  xp: number;
  unspentPoints: number;
  knownSpells: string[];
  learnedRecipes: string[];
}

/**
 * Serializable character payload for the save system (overhaul M2). Same shape
 * as the persisted CharacterSave, but exported/imported explicitly so a save
 * slot can embed it and `applyPayload()` can restore it.
 */
export interface CharacterPayload {
  appearance: Appearance;
  base: BaseStats;
  name: string | null;
  role: RoleKey | null;
  gold: number;
  xp: number;
  unspentPoints: number;
  knownSpells: string[];
  learnedRecipes: string[];
}

/** localStorage may be unavailable (private mode / SSR) — guard every access. */
function safeLoad(): CharacterSave | null {
  try {
    const raw = window.localStorage.getItem(CHARACTER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CharacterSave>;
    if (!parsed || typeof parsed !== "object" || !parsed.appearance) return null;
    return {
      appearance: { ...DEFAULT_APPEARANCE, ...parsed.appearance },
      base: { ...BASE_STATS, ...(parsed.base ?? {}) },
      // Legacy saves (pre-character-build) carry no progression fields —
      // default them so the creation flow can finish the character instead
      // of discarding the locked-in sex/appearance.
      name: parsed.name ?? null,
      role: parsed.role ?? null,
      gold: parsed.gold ?? STARTING_GOLD,
      xp: parsed.xp ?? 0,
      unspentPoints: parsed.unspentPoints ?? 0,
      knownSpells: Array.isArray(parsed.knownSpells) ? parsed.knownSpells : [],
      learnedRecipes: Array.isArray(parsed.learnedRecipes) ? parsed.learnedRecipes : [],
    };
  } catch {
    return null;
  }
}

function safeSave(data: CharacterSave): void {
  try {
    window.localStorage.setItem(CHARACTER_KEY, JSON.stringify(data));
  } catch {
    // Storage full/unavailable — the character still lives for this session.
  }
}

/** Everything the creation flow collects before the character is sealed. */
export interface CreationInput {
  name: string;
  sex: Sex;
  /** Appearance choices (sex is taken from `sex` and locked afterwards). */
  look: Omit<Appearance, "sex">;
  role: RoleKey;
}

/** Snapshot of active buffs with their remaining time, for React rendering. */
export interface BuffView {
  label: string;
  target: string;
  amount: number;
  /** Milliseconds left before expiry (>= 0). */
  remainingMs: number;
}

/**
 * Character sheet singleton. Mirrors InventoryStore's shape: getInstance() for
 * engine/React callers, a `view` snapshot for polling, and an onChange hook so
 * the scene can refresh the player sprite / stat-derived modifiers when the
 * character changes.
 */
export class CharacterStore {
  private static instance?: CharacterStore;

  /** Null until the player picks a sex at first launch (then permanently fixed). */
  private appearance: Appearance | null = null;
  /** Base attributes — role spread at creation, grown by spent points. */
  private base: BaseStats = { ...BASE_STATS };

  /** Character name — null until the creation flow completes. */
  private name: string | null = null;
  /** Starting role — null until the creation flow completes. */
  private role: RoleKey | null = null;
  /** Gold purse (commerce hooks in Phase 2; persisted now so it survives). */
  private gold = STARTING_GOLD;
  /** Cumulative XP (kills, quests, tasks). Drives level via levelFromXp(). */
  private xp = 0;
  /** Unspent attribute points granted by levels. */
  private unspentPoints = 0;
  /** Keys of spells purchased from town wizards. */
  private knownSpells: string[] = [];
  /** Keys of potion recipes learned (crafting hooks in Phase 2). */
  private learnedRecipes: string[] = [];
  /** Temporary consumable buffs currently active (not persisted — they lapse). */
  private buffs: ActiveBuff[] = [];

  /** Subscribers fired after any change (scene re-bakes sprite / re-applies stats). */
  private readonly listeners = new Set<() => void>();

  static getInstance(): CharacterStore {
    if (!CharacterStore.instance) {
      const store = new CharacterStore();
      const saved = typeof window !== "undefined" ? safeLoad() : null;
      if (saved) {
        store.appearance = saved.appearance;
        store.base = saved.base;
        store.name = saved.name;
        store.role = saved.role;
        store.gold = saved.gold;
        store.xp = saved.xp;
        store.unspentPoints = saved.unspentPoints;
        store.knownSpells = [...saved.knownSpells];
        store.learnedRecipes = [...saved.learnedRecipes];
      }
      CharacterStore.instance = store;
    }
    return CharacterStore.instance;
  }

  /** Reset the singleton (tests / scene reload). Does NOT clear localStorage. */
  static reset(): void {
    CharacterStore.instance = undefined;
  }

  // -----------------------------------------------------------------------
  // Creation
  // -----------------------------------------------------------------------

  /** True until the creation flow completes — the UI blocks on this. */
  get needsCreation(): boolean {
    return this.name === null || this.role === null;
  }

  /** True once a sex has been chosen (blocks re-choosing; sex is permanent). */
  get hasSex(): boolean {
    return this.appearance !== null;
  }

  /**
   * Seal the character: name, sex, appearance, and role. Rejected once created
   * (the creation flow runs exactly once per character). If a sex was already
   * chosen at first launch, it WINS over the input — sex is permanent.
   */
  createCharacter(input: CreationInput): boolean {
    if (!this.needsCreation) return false;
    const trimmed = input.name.trim();
    if (!trimmed) return false;
    const sex: Sex = this.appearance?.sex ?? input.sex;
    this.appearance = { ...input.look, sex };
    this.name = trimmed;
    this.role = input.role;
    this.base = { ...ROLES[input.role].base };
    this.gold = STARTING_GOLD;
    this.persist();
    this.emit();
    return true;
  }

  /**
   * Full wipe for "New Game" from the Title Screen: every field returns to
   * pre-creation state (including appearance/sex, so the creation flow runs
   * from scratch), and the persisted character is erased from localStorage.
   * The singleton itself is kept — the scene's listeners stay attached.
   */
  resetForNewGame(): void {
    this.appearance = null;
    this.base = { ...BASE_STATS };
    this.name = null;
    this.role = null;
    this.gold = STARTING_GOLD;
    this.xp = 0;
    this.unspentPoints = 0;
    this.knownSpells = [];
    this.learnedRecipes = [];
    this.buffs = [];
    if (typeof window !== "undefined") {
      try {
        window.localStorage.removeItem(CHARACTER_KEY);
      } catch {
        /* storage blocked — in-memory reset still applies */
      }
    }
    this.emit();
  }

  // -----------------------------------------------------------------------
  // Appearance (always swappable; sex never is)
  // -----------------------------------------------------------------------

  /**
   * Apply an appearance edit. Sex is intentionally NOT patchable here —
   * it is set once at first launch / creation and never changes.
   */
  setAppearance(patch: Partial<Omit<Appearance, "sex">>): void {
    if (!this.appearance) return; // must choose a sex first
    this.appearance = { ...this.appearance, ...patch };
    this.persist();
    this.emit();
  }

  /** Current appearance (null before the sex choice). */
  get currentAppearance(): Appearance | null {
    return this.appearance ? { ...this.appearance } : null;
  }

  // -----------------------------------------------------------------------
  // Progression: XP, levels, attribute points, gold
  // -----------------------------------------------------------------------

  /** Base attributes (role spread + spent points; gear deltas live elsewhere). */
  get baseStats(): BaseStats {
    return { ...this.base };
  }

  /** Overwrite base stats wholesale (reserved for future level/feat growth). */
  setBaseStats(base: BaseStats): void {
    this.base = { ...base };
    this.persist();
    this.emit();
  }

  /**
   * Award XP and apply any level-ups it triggers (each level grants
   * POINTS_PER_LEVEL spendable attribute points). Returns the number of levels
   * gained so callers can fire a flourish.
   */
  addXp(amount: number): number {
    if (amount <= 0) return 0;
    const before = levelFromXp(this.xp);
    this.xp += amount;
    const after = levelFromXp(this.xp);
    const gained = Math.max(0, after - before);
    if (gained > 0) this.unspentPoints += gained * POINTS_PER_LEVEL;
    this.persist();
    this.emit();
    return gained;
  }

  /** Spend one attribute point on a base stat. Returns false if none left. */
  spendPoint(stat: keyof BaseStats): boolean {
    if (this.unspentPoints <= 0) return false;
    this.unspentPoints--;
    this.base = { ...this.base, [stat]: this.base[stat] + 1 };
    this.persist();
    this.emit();
    return true;
  }

  /** Current XP total and the level/progress readout for bars. */
  get xpView(): { total: number; level: number; into: number; needed: number } {
    const p = xpProgress(this.xp);
    return { total: this.xp, ...p };
  }

  /** Add gold (loot value, quest rewards). */
  addGold(amount: number): void {
    if (amount <= 0) return;
    this.gold += amount;
    this.persist();
    this.emit();
  }

  /** Spend gold (wizard purchases, alchemist formulas). Returns false if short. */
  spendGold(amount: number): boolean {
    if (amount < 0 || this.gold < amount) return false;
    this.gold -= amount;
    this.persist();
    this.emit();
    return true;
  }

  // -----------------------------------------------------------------------
  // Knowledge: spells + recipes (basic, data-only)
  // -----------------------------------------------------------------------

  /** Keys of spells the character has purchased. */
  get spells(): readonly string[] {
    return [...this.knownSpells];
  }

  /** Keys of potion recipes the character has learned. */
  get recipes(): readonly string[] {
    return [...this.learnedRecipes];
  }

  /** True if the spell is already known. */
  hasSpell(key: string): boolean {
    return this.knownSpells.includes(key);
  }

  /** True if the recipe is already learned. */
  hasRecipe(key: string): boolean {
    return this.learnedRecipes.includes(key);
  }

  /**
   * Purchase and learn a spell from the town wizard: checks the level gate and
   * the gold price. Returns false when unknown, already known, under-leveled,
   * or too poor.
   */
  learnSpell(key: string): boolean {
    const def = SPELLS[key];
    if (!def || this.hasSpell(key)) return false;
    if (levelFromXp(this.xp) < def.levelReq) return false;
    if (!this.spendGold(def.cost)) return false;
    this.knownSpells.push(key);
    this.persist();
    this.emit();
    return true;
  }

  /**
   * Learn a potion recipe from the alchemist: checks the gold price (the
   * ingredients themselves are consumed at brewing time, Phase 2).
   */
  learnRecipe(key: string): boolean {
    const def = RECIPES[key];
    if (!def || this.hasRecipe(key)) return false;
    if (!this.spendGold(def.cost)) return false;
    this.learnedRecipes.push(key);
    this.persist();
    this.emit();
    return true;
  }

  // -----------------------------------------------------------------------
  // Temporary buffs (food / drink / potions)
  // -----------------------------------------------------------------------

  /** Activate a consumable buff (expires after its duration; not persisted). */
  applyBuff(buff: ConsumableBuff | undefined): void {
    if (!buff) return;
    this.buffs = [...this.activeBuffs.map((b) => b), { buff, expiresAt: Date.now() + buff.durationMs }];
    this.emit();
  }

  /** Active (non-expired) buffs, pruning lapsed ones in place. */
  get activeBuffs(): ActiveBuff[] {
    const now = Date.now();
    const kept = this.buffs.filter((b) => b.expiresAt > now);
    if (kept.length !== this.buffs.length) this.buffs = kept;
    return kept.map((b) => ({ buff: { ...b.buff }, expiresAt: b.expiresAt }));
  }

  /** Fold every active buff into one ItemBonuses block (equipment pipeline shape). */
  get buffBonuses(): ItemBonuses {
    let out: ItemBonuses = {};
    for (const { buff } of this.activeBuffs) out = applyBuffToBonuses(out, buff);
    return out;
  }

  /** Buffs as a render-ready list (label/target/amount + remaining ms). */
  get buffViews(): BuffView[] {
    const now = Date.now();
    return this.activeBuffs.map(({ buff, expiresAt }) => ({
      label: buff.label,
      target: buff.target,
      amount: buff.amount,
      remainingMs: Math.max(0, expiresAt - now),
    }));
  }

  /**
   * Resolve the full stat block: base attributes + equipment bonuses + active
   * buffs → derived abilities. The equipment pipeline passes the bonuses folded
   * from equipped items; buffs ride the same shape so both stack identically.
   */
  totalStats(equipmentBonuses: ItemBonuses = {}): TotalStats {
    return computeStats(this.base, mergeBonuses([equipmentBonuses, this.buffBonuses]));
  }

  /** XP needed for the NEXT level (0-indexed convenience for HUD bars). */
  get xpToNextLevel(): number {
    const level = levelFromXp(this.xp);
    return xpForLevel(level + 1) - this.xp;
  }

  // -----------------------------------------------------------------------
  // Plumbing
  // -----------------------------------------------------------------------

  /** Subscribe to changes; returns an unsubscribe function. */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Snapshot for React polling. */
  get view(): {
    needsCreation: boolean;
    hasSex: boolean;
    appearance: Appearance | null;
    name: string | null;
    role: RoleKey | null;
    base: BaseStats;
    gold: number;
    xp: { total: number; level: number; into: number; needed: number };
    unspentPoints: number;
    knownSpells: string[];
    learnedRecipes: string[];
    buffs: BuffView[];
  } {
    return {
      needsCreation: this.needsCreation,
      hasSex: this.hasSex,
      appearance: this.appearance ? { ...this.appearance } : null,
      name: this.name,
      role: this.role,
      base: { ...this.base },
      gold: this.gold,
      xp: this.xpView,
      unspentPoints: this.unspentPoints,
      knownSpells: [...this.knownSpells],
      learnedRecipes: [...this.learnedRecipes],
      buffs: this.buffViews,
    };
  }

  // -----------------------------------------------------------------------
  // Save/load serialization (overhaul M2)
  // -----------------------------------------------------------------------

  /**
   * Export the character's full progression as a plain, serializable payload
   * for the save system. Pure data — no functions, no store references — so it
   * round-trips cleanly through JSON inside a save slot.
   */
  exportPayload(): CharacterPayload {
    return {
      appearance: { ...(this.appearance ?? { ...DEFAULT_APPEARANCE }) },
      base: { ...this.base },
      name: this.name,
      role: this.role,
      gold: this.gold,
      xp: this.xp,
      unspentPoints: this.unspentPoints,
      knownSpells: [...this.knownSpells],
      learnedRecipes: [...this.learnedRecipes],
    };
  }

  /**
   * Restore a character from a save payload: overwrites every field, persists
   * to localStorage (so the restored character is also the "current" one), and
   * notifies listeners (the scene re-bakes the sprite + re-applies stats).
   * Buffs are deliberately NOT restored — they are transient and lapse anyway.
   */
  applyPayload(payload: CharacterPayload): void {
    if (!payload || typeof payload !== "object" || !payload.appearance) return;
    this.appearance = { ...DEFAULT_APPEARANCE, ...payload.appearance };
    this.base = { ...BASE_STATS, ...(payload.base ?? {}) };
    this.name = payload.name ?? null;
    this.role = payload.role ?? null;
    this.gold = Number.isFinite(payload.gold) ? payload.gold : STARTING_GOLD;
    this.xp = Number.isFinite(payload.xp) ? payload.xp : 0;
    this.unspentPoints = Number.isFinite(payload.unspentPoints) ? payload.unspentPoints : 0;
    this.knownSpells = Array.isArray(payload.knownSpells) ? [...payload.knownSpells] : [];
    this.learnedRecipes = Array.isArray(payload.learnedRecipes) ? [...payload.learnedRecipes] : [];
    this.buffs = [];
    this.persist();
    this.emit();
  }

  private persist(): void {
    safeSave({
      appearance: this.appearance ?? { ...DEFAULT_APPEARANCE },
      base: this.base,
      name: this.name,
      role: this.role,
      gold: this.gold,
      xp: this.xp,
      unspentPoints: this.unspentPoints,
      knownSpells: [...this.knownSpells],
      learnedRecipes: [...this.learnedRecipes],
    });
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }
}

/** Re-export the role table so UI layers don't need to reach into stats.ts. */
export { ROLES, ROLE_KEYS };
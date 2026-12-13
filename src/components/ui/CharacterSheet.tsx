"use client";

/**
 * Character sheet — the paper-doll panel. Reads the CharacterStore singleton
 * (identity, stats, XP, appearance, buffs) plus the InventoryStore's equipped
 * slots, and renders:
 *
 *  - identity header (name / role / level / XP bar / gold),
 *  - the paper doll: a CSS avatar surrounded by the six equipment slots, each
 *    showing its item's attribute bonuses (e.g. "+3 STR · +2 Melee Power"),
 *  - base attributes with spendable-point "+" buttons and gear/buff deltas,
 *  - derived abilities,
 *  - active effects (consumable buffs with countdown),
 *  - the appearance editor (skin / hair style / hair color / face / facial
 *    hair — sex shown locked, it is fixed at first choice),
 *  - known spells & recipes (basic knowledge from town wizards).
 *
 * Same polling pattern as InventoryPanel: a short interval re-reads `view`
 * so kills/loot/buff expiry show up without any engine→React coupling.
 */
import { useEffect, useState } from "react";
import { SaveLoadScreen } from "@/components/ui/SaveLoadScreen";
import { SettingsScreen } from "@/components/ui/SettingsScreen";
import {
  CharacterStore,
  SKIN_TONES,
  HAIR_COLORS,
  HAIR_STYLE_LABELS,
  FACE_LABELS,
  FACIAL_HAIR_LABELS,
  ROLES,
  SPELLS,
  RECIPES,
  type Appearance,
} from "@/engine/gameState/character";
import { InventoryStore, EQUIP_SLOTS, type ItemKind } from "@/engine/gameState/inventory";
import { ITEMS } from "@/engine/items/item";
import {
  mergeBonuses,
  type BaseStats,
  type DerivedAbilities,
  type ItemBonuses,
  type RoleKey,
  type RoleDef,
} from "@/engine/gameState/stats";
import { Doll } from "./Doll";
import { X, Plus, Lock, Coins, Star } from "lucide-react";

const POLL_MS = 300;

/** Display labels for the five base attributes. */
const STAT_LABELS: Record<keyof BaseStats, string> = {
  str: "Strength",
  dex: "Dexterity",
  int: "Intelligence",
  con: "Constitution",
  chr: "Charisma",
};

/** Display labels for the six derived abilities. */
const DERIVED_LABELS: Record<keyof DerivedAbilities, string> = {
  meleePower: "Melee Power",
  rangedPower: "Range Power",
  perception: "Perception",
  spellPower: "Spell Power",
  physicalRes: "Physical Resist",
  magicalRes: "Magical Resist",
};

/** Fold every equipped item's bonuses into one block (same math the scene uses). */
function equipmentBonuses(): ItemBonuses {
  const inv = InventoryStore.getInstance();
  const list: ItemBonuses[] = [];
  for (const slot of EQUIP_SLOTS) {
    const key = inv.equipped[slot];
    if (!key) continue;
    const def = ITEMS[key];
    if (def?.bonuses) list.push(def.bonuses);
  }
  return mergeBonuses(list);
}

/** Render an ItemBonuses block as short chips: "+3 STR", "+2 Melee Power". */
function bonusChips(b: ItemBonuses): string[] {
  const out: string[] = [];
  if (b.stats) {
    for (const k of Object.keys(STAT_LABELS) as (keyof BaseStats)[]) {
      const v = b.stats[k];
      if (v) out.push(`+${v} ${k.toUpperCase()}`);
    }
  }
  if (b.derived) {
    for (const k of Object.keys(DERIVED_LABELS) as (keyof DerivedAbilities)[]) {
      const v = b.derived[k];
      if (v) out.push(`+${v} ${DERIVED_LABELS[k]}`);
    }
  }
  return out;
}

export function CharacterSheet({
  className,
  onClose,
}: {
  className?: string;
  onClose: () => void;
}) {
  const store = CharacterStore.getInstance();
  const [view, setView] = useState(store.view);
  const [equipView, setEquipView] = useState(() => InventoryStore.getInstance().view);
  // Run menu (overhaul M2): none | save | load | settings overlays.
  const [menu, setMenu] = useState<"none" | "save" | "load" | "settings">("none");

  // Poll both stores: buffs expire on wall-clock time and loot lands without
  // any React-visible signal, so a short interval is the simplest sync.
  useEffect(() => {
    const id = window.setInterval(() => {
      setView(store.view);
      setEquipView(InventoryStore.getInstance().view);
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [store]);

  const bonuses = equipmentBonuses();
  const totals = store.totalStats(bonuses);
  // Cast keeps the index typed even when upstream inference degrades (e.g.
  // missing @types/react in some sandboxes turns `view` into `any`).
  const roleKey = view.role as RoleKey | null;
  const role: RoleDef | null = roleKey ? ROLES[roleKey] : null;
  const xpPct = view.xp.needed > 0 ? Math.min(100, (view.xp.into / view.xp.needed) * 100) : 0;

  function spend(stat: keyof BaseStats): void {
    store.spendPoint(stat);
    setView(store.view);
  }

  function edit(patch: Partial<Omit<Appearance, "sex">>): void {
    store.setAppearance(patch);
    setView(store.view);
  }

  const appearance = view.appearance;
  const male = appearance?.sex === "male";

  // Equipped templates for the paper-doll gear overlays (M5). Read from the
  // polled inventory view so the doll re-bakes the moment a slot is cycled.
  const weaponDef = equipView.equipped.weapon ? ITEMS[equipView.equipped.weapon] ?? null : null;
  const armorDef = equipView.equipped.armor ? ITEMS[equipView.equipped.armor] ?? null : null;
  const helmDef = equipView.equipped.helm ? ITEMS[equipView.equipped.helm] ?? null : null;

  /**
   * Cycle the equipped item in `slot` to the next owned template (M5 tap-to-cycle)
   * and re-read the inventory view immediately so the doll + stat deltas update on
   * the same tap (the 300ms poll would catch it otherwise).
   */
  function cycle(slot: ItemKind): void {
    const inv = InventoryStore.getInstance();
    inv.cycleSlot(slot);
    setEquipView(inv.view);
  }

  return (
    <div
      className={`relative flex flex-col overflow-hidden rounded-md border border-ash bg-pathstone/95 shadow-2xl backdrop-blur ${className ?? ""}`}
    >
      {/* --- Header: identity + XP --- */}
      <header className="flex items-start justify-between gap-2 border-b border-ash px-3 py-2">
        <div className="min-w-0">
          <h2 className="truncate font-mono text-sm font-bold uppercase tracking-widest text-slate-100">
            {view.name ?? "Unnamed"}
            {role && <span className="ml-2 text-[11px] font-normal text-ember">{role.name}</span>}
          </h2>
          <div className="mt-1 flex items-center gap-2 text-[11px] text-frost">
            <span className="inline-flex items-center gap-1 text-amber-300">
              <Star className="h-3 w-3" /> Lv {view.xp.level}
            </span>
            <span className="inline-flex items-center gap-1 text-yellow-200">
              <Coins className="h-3 w-3" /> {view.gold}g
            </span>
            {view.unspentPoints > 0 && (
              <span className="animate-pulse rounded bg-ember/20 px-1.5 py-0.5 font-semibold text-ember">
                {view.unspentPoints} point{view.unspentPoints > 1 ? "s" : ""} to spend
              </span>
            )}
          </div>
          <div className="mt-1.5 h-1.5 w-40 overflow-hidden rounded-full bg-obsidian sm:w-56">
            <div className="h-full rounded-full bg-gradient-to-r from-ember to-amber-400" style={{ width: `${xpPct}%` }} />
          </div>
        </div>
        <button
          onClick={onClose}
          aria-label="Close character sheet"
          className="rounded p-1 text-frost transition hover:bg-ash hover:text-slate-100"
        >
          <X className="h-4 w-4" />
        </button>
      </header>

      <div className="ui-scroll min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {/* --- Paper doll + equipment slots --- */}
        <div className="grid grid-cols-[1fr_auto_1fr] items-start gap-2">
          {/* Left column: armor / clothing / bag */}
          <div className="flex flex-col gap-1.5">
            {(["armor", "clothing", "bag"] as ItemKind[]).map((slot) => (
              <SlotChip
                key={slot}
                slot={slot}
                equippedKey={equipView.equipped[slot]}
                ownedCount={equipView.items.filter((i) => i.kind === slot).length}
                onCycle={() => cycle(slot)}
              />
            ))}
          </div>

          {/* Center: the doll itself (wearing its equipped gear, M5). */}
          <div className="flex flex-col items-center gap-1 px-1">
            {appearance ? (
              <Doll
                appearance={appearance}
                size={84}
                weapon={weaponDef}
                armor={armorDef}
                helm={helmDef}
              />
            ) : (
              <div className="flex h-[118px] w-[84px] items-center justify-center rounded border border-dashed border-ash text-[10px] text-frost">
                no form yet
              </div>
            )}
            <span className="font-mono text-[10px] uppercase tracking-widest text-frost">
              {appearance ? `${appearance.sex} · ${role?.name ?? "unmade"}` : "—"}
            </span>
          </div>

          {/* Right column: helm / weapon / pouch */}
          <div className="flex flex-col gap-1.5">
            {(["helm", "weapon", "pouch"] as ItemKind[]).map((slot) => (
              <SlotChip
                key={slot}
                slot={slot}
                equippedKey={equipView.equipped[slot]}
                ownedCount={equipView.items.filter((i) => i.kind === slot).length}
                onCycle={() => cycle(slot)}
              />
            ))}
          </div>
        </div>

        {/* --- Base attributes (spendable) --- */}
        <section className="mt-3">
          <h3 className="mb-1 font-mono text-[10px] uppercase tracking-widest text-frost">Attributes</h3>
          <div className="grid grid-cols-1 gap-1">
            {(Object.keys(STAT_LABELS) as (keyof BaseStats)[]).map((k) => {
              const total = totals.base[k];
              const delta = total - view.base[k];
              return (
                <div key={k} className="flex items-center gap-2 rounded bg-obsidian/60 px-2 py-1">
                  <span className="w-24 text-[11px] uppercase tracking-wider text-slate-300">
                    {STAT_LABELS[k]}
                  </span>
                  <span className="w-7 text-right font-mono text-sm text-slate-100">{total}</span>
                  {delta > 0 && <span className="font-mono text-[10px] text-emerald-400">+{delta}</span>}
                  {view.unspentPoints > 0 && (
                    <button
                      onClick={() => spend(k)}
                      aria-label={`Spend a point on ${STAT_LABELS[k]}`}
                      className="ml-auto inline-flex h-5 w-5 items-center justify-center rounded bg-ember/80 text-pathstone transition hover:bg-ember active:scale-90"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* --- Derived abilities --- */}
        <section className="mt-3">
          <h3 className="mb-1 font-mono text-[10px] uppercase tracking-widest text-frost">Abilities</h3>
          <div className="grid grid-cols-2 gap-1">
            {(Object.keys(DERIVED_LABELS) as (keyof DerivedAbilities)[]).map((k) => (
              <div key={k} className="flex items-center justify-between rounded bg-obsidian/60 px-2 py-1">
                <span className="text-[10px] uppercase tracking-wider text-frost">{DERIVED_LABELS[k]}</span>
                <span className="font-mono text-sm text-slate-100">{totals.derived[k]}</span>
              </div>
            ))}
          </div>
        </section>

        {/* --- Active effects (buff countdowns) --- */}
        <section className="mt-3">
          <h3 className="mb-1 font-mono text-[10px] uppercase tracking-widest text-frost">Active Effects</h3>
          {view.buffs.length === 0 ? (
            <p className="text-[11px] italic text-frost">None — eat, drink, or quench a potion to gain one.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {view.buffs.map((b, i) => (
                <span
                  key={`${b.label}-${i}`}
                  className="inline-flex items-center gap-1.5 rounded border border-emerald-700/60 bg-emerald-900/30 px-2 py-0.5 text-[11px] text-emerald-200"
                >
                  {b.label}
                  <span className="font-mono text-emerald-400">
                    +{b.amount} {b.target.toUpperCase()}
                  </span>
                  <span className="font-mono text-[10px] text-frost">{Math.ceil(b.remainingMs / 1000)}s</span>
                </span>
              ))}
            </div>
          )}
        </section>

        {/* --- Appearance editor (sex locked) --- */}
        {appearance && (
          <section className="mt-3">
            <h3 className="mb-1 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-frost">
              Appearance
              <span className="inline-flex items-center gap-1 rounded bg-ash/60 px-1.5 py-0.5 text-[9px] normal-case text-frost">
                <Lock className="h-2.5 w-2.5" /> {appearance.sex} is fixed
              </span>
            </h3>

            {/* Skin tone swatches. */}
            <div className="mb-1.5 flex items-center gap-1.5">
              <span className="w-16 text-[10px] uppercase text-frost">Skin</span>
              {SKIN_TONES.map((tone) => (
                <button
                  key={tone}
                  onClick={() => edit({ skinTone: tone })}
                  aria-label={`Skin tone ${tone}`}
                  className={`h-5 w-5 rounded-full border-2 transition ${
                    appearance.skinTone === tone ? "border-ember" : "border-transparent hover:border-ash"
                  }`}
                  style={{ backgroundColor: tone }}
                />
              ))}
            </div>

            {/* Hair style buttons. */}
            <div className="mb-1.5 flex items-center gap-1.5">
              <span className="w-16 text-[10px] uppercase text-frost">Hair</span>
              {HAIR_STYLE_LABELS.map((label, i) => (
                <button
                  key={label}
                  onClick={() => edit({ hairStyle: i })}
                  className={`rounded px-1.5 py-0.5 text-[10px] transition ${
                    appearance.hairStyle === i
                      ? "bg-ember/80 text-pathstone"
                      : "bg-ash/60 text-slate-300 hover:bg-ash"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Hair color swatches. */}
            <div className="mb-1.5 flex items-center gap-1.5">
              <span className="w-16 text-[10px] uppercase text-frost">Color</span>
              {HAIR_COLORS.map((c) => (
                <button
                  key={c}
                  onClick={() => edit({ hairColor: c })}
                  aria-label={`Hair color ${c}`}
                  className={`h-5 w-5 rounded-full border-2 transition ${
                    appearance.hairColor === c ? "border-ember" : "border-transparent hover:border-ash"
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>

            {/* Face variant. */}
            <div className="mb-1.5 flex items-center gap-1.5">
              <span className="w-16 text-[10px] uppercase text-frost">Face</span>
              {FACE_LABELS.map((label, i) => (
                <button
                  key={label}
                  onClick={() => edit({ face: i })}
                  className={`rounded px-1.5 py-0.5 text-[10px] transition ${
                    appearance.face === i
                      ? "bg-ember/80 text-pathstone"
                      : "bg-ash/60 text-slate-300 hover:bg-ash"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Facial hair — men only; hidden (not merely disabled) for women,
                matching the sprite renderer which ignores it for women. */}
            {male && (
              <div className="flex items-center gap-1.5">
                <span className="w-16 text-[10px] uppercase text-frost">Facial</span>
                {FACIAL_HAIR_LABELS.map((label, i) => (
                  <button
                    key={label}
                    onClick={() => edit({ facialHair: i })}
                    className={`rounded px-1.5 py-0.5 text-[10px] transition ${
                      appearance.facialHair === i
                        ? "bg-ember/80 text-pathstone"
                        : "bg-ash/60 text-slate-300 hover:bg-ash"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {/* --- Knowledge: spells + recipes (basic) --- */}
        <section className="mt-3 pb-1">
          <h3 className="mb-1 font-mono text-[10px] uppercase tracking-widest text-frost">Knowledge</h3>
          <div className="flex flex-wrap gap-1.5">
            {view.knownSpells.length === 0 && view.learnedRecipes.length === 0 && (
              <p className="text-[11px] italic text-frost">
                Nothing learned yet — the town wizard sells spells, the alchemist sells recipes.
              </p>
            )}
            {view.knownSpells.map((key) => (
              <span key={key} className="rounded border border-indigo-700/60 bg-indigo-900/30 px-2 py-0.5 text-[11px] text-indigo-200">
                ✦ {SPELLS[key]?.name ?? key}
              </span>
            ))}
            {view.learnedRecipes.map((key) => (
              <span key={key} className="rounded border border-amber-700/60 bg-amber-900/30 px-2 py-0.5 text-[11px] text-amber-200">
                ⚗ {RECIPES[key]?.name ?? key}
              </span>
            ))}
          </div>
        </section>
      </div>

      {/* --- Run menu (overhaul M2): save / load / settings / exit --- */}
      <footer className="grid grid-cols-2 gap-1.5 border-t border-ash px-3 py-2 sm:grid-cols-4">
        <MenuButton label="Save Game" onClick={() => setMenu("save")} />
        <MenuButton label="Load Game" onClick={() => setMenu("load")} />
        <MenuButton label="Settings" onClick={() => setMenu("settings")} />
        <MenuButton
          label="Exit to Main Menu"
          accent
          onClick={() => window.dispatchEvent(new CustomEvent("obsidian-exit"))}
        />
      </footer>

      {/* Overlays stack above the sheet itself (same decoupled-event pattern
          as the rest: the engine hears `obsidian-exit` / save / load events). */}
      {menu !== "none" && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-obsidian/80 p-2 backdrop-blur-sm sm:p-4">
          {menu === "settings" ? (
            <SettingsScreen
              className="max-h-[90%] w-[min(92%,26rem)]"
              onClose={() => setMenu("none")}
            />
          ) : (
            <SaveLoadScreen
              mode={menu}
              inGame
              className="max-h-[92%] w-[min(94%,28rem)]"
              onClose={() => setMenu("none")}
            />
          )}
        </div>
      )}
    </div>
  );
}

/** Compact run-menu button (footer of the paper-doll sheet). */
function MenuButton({
  label,
  onClick,
  accent = false,
}: {
  label: string;
  onClick: () => void;
  accent?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={
        accent
          ? "rounded border border-ember/50 bg-ember/10 px-2 py-1.5 font-mono text-[10px] uppercase tracking-widest text-ember transition hover:bg-ember/25 active:scale-95"
          : "rounded border border-ash bg-obsidian/60 px-2 py-1.5 font-mono text-[10px] uppercase tracking-widest text-slate-300 transition hover:border-frost/60 hover:bg-ash active:scale-95"
      }
    >
      {label}
    </button>
  );
}

/**
 * One equipment slot on the paper doll: item + bonuses, and (M5) **tap to cycle**
 * through the owned templates for that slot. The owned-count badge appears only
 * when there's more than one option, so a single-item slot reads as a plain
 * display chip rather than a no-op button.
 */
function SlotChip({
  slot,
  equippedKey,
  ownedCount,
  onCycle,
}: {
  slot: ItemKind;
  equippedKey: string | null;
  /** How many owned templates can fill this slot. */
  ownedCount: number;
  /** Advance the slot to the next owned template (M5 tap-to-cycle). */
  onCycle: () => void;
}) {
  const item = equippedKey ? ITEMS[equippedKey] : undefined;
  const chips = item?.bonuses ? bonusChips(item.bonuses) : [];
  // Part A (§2i): cycling is possible whenever there's something to switch TO —
  // multiple owned templates, OR an empty slot with at least one owned item
  // (the M5 gate `ownedCount > 1` blocked equipping your first/only item,
  // exactly when the player needs it). cycleSlot handles both cases.
  const canCycle = ownedCount > 1 || (!equippedKey && ownedCount > 0);
  return (
    <button
      type="button"
      onClick={canCycle ? onCycle : undefined}
      disabled={!canCycle}
      title={
        canCycle
          ? equippedKey
            ? `Tap to cycle — ${ownedCount} owned`
            : `Tap to equip — ${ownedCount} owned`
          : undefined
      }
      className={`min-h-[42px] w-full rounded border px-1.5 py-1 text-left transition ${
        item ? "border-ash bg-obsidian/70" : "border-dashed border-ash/50 bg-obsidian/30"
      } ${
        canCycle
          ? "cursor-pointer hover:border-ember/70 hover:bg-obsidian active:scale-[0.98]"
          : "cursor-default"
      }`}
    >
      <p className="flex items-center justify-between gap-1 font-mono text-[9px] uppercase tracking-widest text-frost">
        <span className="truncate">{slot}</span>
        {ownedCount > 1 && (
          <span className="shrink-0 rounded bg-ember/25 px-1 font-semibold text-ember">
            {ownedCount}
          </span>
        )}
      </p>
      {item ? (
        <>
          <p className="truncate text-[11px] text-slate-100">{item.name}</p>
          {chips.length > 0 && (
            <p className="mt-0.5 text-[9px] leading-tight text-emerald-400">{chips.join(" · ")}</p>
          )}
        </>
      ) : (
        <p className="text-[10px] italic text-frost/70">empty</p>
      )}
    </button>
  );
}
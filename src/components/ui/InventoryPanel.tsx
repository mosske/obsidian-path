"use client";

/**
 * Inventory HUD panel — reads the singleton InventoryStore and renders equipment
 * slots (weapon + armor) plus a consumable row. Live-synced via a short poll so
 * loot drops from kills appear without a React re-render trigger.
 *
 * Placeholder-data layer: items are drawn procedurally; final pixel-art sheets
 * replace the `color` field later. No Phaser dependency — pure React + store.
 */
import { useEffect, useState } from "react";
import { InventoryStore, EQUIP_SLOTS, type ItemKind } from "@/engine/gameState/inventory";
import { ITEMS, RARITY_COLORS, type ItemDef, type Rarity } from "@/engine/items/item";
import { Shield, Sword, FlaskConical, X, Sparkles } from "lucide-react";

export function InventoryPanel({ className }: { className?: string }) {
  const store = InventoryStore.getInstance();
  if (!store) return null;

  const [view, setView] = useState(store.view);
  useEffect(() => {
    const iv = setInterval(() => setView(store.view), 400);
    // DOM lib types setInterval as returning number, so clear via window.
    return () => window.clearInterval(iv);
  }, [store]);

  const equip = view.equipped; // Record<ItemKind, string | null>
  const ownedKeys = (kind: ItemKind): string[] =>
    view.items.filter((i: ItemDef) => i.kind === kind).map((i: ItemDef) => i.key);

  /** Cycle to the next owned template of `slot` that isn't currently equipped. */
  function cycleEquip(slot: ItemKind): void {
    const keys = ownedKeys(slot);
    if (keys.length < 2) return;
    const current = equip[slot];
    const idx = current ? keys.indexOf(current) : -1;
    store.equip(slot, keys[(idx + 1) % keys.length]);
    setView(store.view);
  }

  function unequip(slot: ItemKind): void {
    store.unequip(slot);
    setView(store.view);
  }

  return (
    <div className={`bg-slate-900/95 border border-slate-700 rounded-lg shadow-xl backdrop-blur ${className ?? ""}`}>
      <header className="flex items-center justify-between px-3 py-2 border-b border-slate-700">
        <h2 className="text-sm font-semibold text-slate-100 tracking-wide flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-amber-400" /> Inventory
        </h2>
        <span className="text-xs text-slate-400">{view.items.length} items</span>
      </header>

      {/* Equipment slots */}
      <div className="grid grid-cols-2 gap-2 p-3">
        {EQUIP_SLOTS.map((slot) => {
          const key = equip[slot];
          const item = key ? ITEMS[key] : undefined;
          return (
            <button
              key={slot}
              onClick={() => cycleEquip(slot)}
              className="flex items-center gap-2 min-h-[46px] rounded-md border border-slate-700 bg-slate-800/60 px-2 py-1 text-left hover:border-slate-500 transition-colors"
            >
              <span className="w-5 h-5 flex items-center justify-center">
                {slot === "weapon" ? (
                  <Sword className={`w-4 h-4 ${item ? "text-slate-100" : "text-slate-600"}`} />
                ) : (
                  <Shield className={`w-4 h-4 ${item ? "text-slate-100" : "text-slate-600"}`} />
                )}
              </span>
              <div className="min-w-0">
                {item ? (
                  <>
                    <p className="text-xs font-medium text-slate-100 truncate">{item.name}</p>
                    <div className="flex items-center gap-1.5">
                      <span className="inline-block w-2 h-2 rounded-full" style={{ backgroundColor: RARITY_COLORS[item.rarity] }} />
                      <span className="text-[11px] text-slate-400 capitalize">{item.kind}</span>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-slate-500 capitalize">{slot} — empty</p>
                )}
              </div>
              {key && (
                <X className="w-3.5 h-3.5 text-slate-500 ml-auto" onClick={(e: { stopPropagation(): void }) => { e.stopPropagation(); unequip(slot); }} />
              )}
            </button>
          );
        })}
      </div>

      {/* Consumables */}
      <div className="px-3 pb-3">
        <p className="text-[11px] uppercase tracking-wider text-slate-500 mb-1.5 flex items-center gap-1.5">
          <FlaskConical className="w-3.5 h-3.5" /> Consumables
        </p>
        {view.consumables.length === 0 ? (
          <p className="text-xs text-slate-500 italic">No consumables yet — kill foes to loot some.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {view.consumables.map((item: ItemDef) => (
              <button
                key={item.key}
                onClick={() => store.useConsumable(item.key)}
                className="flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/60 px-2 py-1 text-xs hover:border-emerald-500 transition-colors"
              >
                <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ backgroundColor: RARITY_COLORS[item.rarity] }} />
                <span className="text-slate-200">{item.name}</span>
                <span className="text-emerald-400">+{item.effect?.heal ?? 0}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export type { Rarity };

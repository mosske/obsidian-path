"use client";

/**
 * Vendor shop modal (overhaul M3b, §2g) — the classic RPG buy screen.
 *
 * Opened by tapping the town vendor NPC (the engine's SiteManager dispatches
 * the decoupled `obsidian-interact` event; GameUI routes it here). Shows the
 * vendor's curated stock with prices, the player's live gold, and one-tap
 * buying through the pure `buyItem` helper (gold check → spend → add item,
 * with a refund guarantee if the bag rejects the add).
 *
 * Stock rows reflect ownership live: the inventory is unique-key, so an item
 * already carried shows "Owned" (consumables free the slot again once used,
 * making potions repeatably buyable). Unaffordable rows dim rather than hide —
 * the shop is a wishlist as much as a register.
 */

import { useEffect, useState } from "react";
import { Coins, X } from "lucide-react";
import { CharacterStore } from "@/engine/gameState/character";
import { InventoryStore } from "@/engine/gameState/inventory";
import { RARITY_COLORS } from "@/engine/items/item";
import { VENDOR_STOCK, stockItem, buyItem } from "@/engine/items/shop";

export function ShopModal({
  className,
  vendorName,
  onClose,
}: {
  className?: string;
  /** Display name of the vendor (from the NPC payload, e.g. "Bram the peddler"). */
  vendorName: string;
  onClose: () => void;
}) {
  const [gold, setGold] = useState(() => CharacterStore.getInstance().view.gold);
  const [owned, setOwned] = useState<ReadonlySet<string>>(() => ownedKeys());
  const [feedback, setFeedback] = useState<{ msg: string; ok: boolean } | null>(null);

  // Refresh gold + ownership while the modal is open — purchases happen
  // outside React, and quest rewards can land mid-shop, so poll lightly.
  useEffect(() => {
    const id = window.setInterval(() => {
      setGold(CharacterStore.getInstance().view.gold);
      setOwned(ownedKeys());
    }, 400);
    return () => window.clearInterval(id);
  }, []);

  function buy(key: string, name: string, value: number): void {
    const result = buyItem(key);
    if (result.ok) {
      setFeedback({ msg: `Bought ${name} · −${value}g`, ok: true });
    } else {
      setFeedback({ msg: result.reason ?? "Purchase failed", ok: false });
    }
    // Sync immediately — the poll would catch up, but instant feedback reads better.
    setGold(CharacterStore.getInstance().view.gold);
    setOwned(ownedKeys());
    window.setTimeout(() => setFeedback(null), 2500);
  }

  return (
    <div
      className={`flex max-h-[88dvh] flex-col overflow-hidden rounded-md border border-ash/60 bg-pathstone/95 backdrop-blur ${className ?? ""}`}
    >
      {/* Header: vendor name + live gold + close. */}
      <div className="flex items-center justify-between gap-2 border-b border-ash/30 px-3 py-2.5">
        <div className="min-w-0">
          <p className="truncate font-mono text-sm font-semibold text-slate-100">{vendorName}</p>
          <p className="flex items-center gap-1 font-mono text-[11px] text-amber-300">
            <Coins className="h-3 w-3 shrink-0" /> {gold}g
          </p>
        </div>
        <button
          onClick={onClose}
          aria-label="Close shop"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-300 transition hover:bg-pathstone active:scale-95"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Feedback line — purchase confirmations and refusals ("Not enough gold"). */}
      {feedback && (
        <div
          className={`border-b border-ash/20 px-3 py-1.5 font-mono text-[11px] ${
            feedback.ok ? "text-emerald-300" : "text-red-300"
          }`}
        >
          {feedback.msg}
        </div>
      )}

      {/* Stock list — scrolls inside the modal so it never fights the viewport lock. */}
      <div className="ui-scroll min-h-0 flex-1 overflow-y-auto px-2 py-2">
        <ul className="flex flex-col gap-1.5">
          {VENDOR_STOCK.map((key) => {
            const def = stockItem(key);
            if (!def) return null;
            const isOwned = owned.has(key);
            const affordable = gold >= def.value;
            return (
              <li
                key={key}
                className="flex items-center gap-2 rounded-md border border-ash/25 bg-obsidian/40 px-2.5 py-2"
              >
                <span
                  className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: RARITY_COLORS[def.rarity] }}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-slate-100">{def.name}</p>
                  <p className="truncate font-mono text-[10px] uppercase tracking-wider text-slate-400">
                    {def.kind}
                    {def.stats?.attack != null && ` · +${def.stats.attack} ATK`}
                    {def.stats?.defense != null && ` · +${def.stats.defense} DEF`}
                    {def.effect?.heal != null && ` · +${def.effect.heal} vit`}
                  </p>
                </div>
                <span
                  className={`shrink-0 font-mono text-[11px] ${
                    affordable || isOwned ? "text-amber-300" : "text-red-400/80"
                  }`}
                >
                  {def.value}g
                </span>
                <button
                  onClick={() => buy(key, def.name, def.value)}
                  disabled={isOwned || !affordable}
                  className={[
                    "shrink-0 rounded-md px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-wider transition active:scale-95",
                    isOwned
                      ? "cursor-default border border-emerald-500/30 bg-emerald-950/40 text-emerald-300/80"
                      : affordable
                        ? "bg-ember/80 text-pathstone hover:bg-ember"
                        : "cursor-not-allowed border border-dimmed/40 bg-dimmed/20 text-dimmed/70",
                  ].join(" ")}
                >
                  {isOwned ? "Owned" : "Buy"}
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      <p className="border-t border-ash/20 px-3 py-1.5 text-center font-mono text-[10px] text-slate-500">
        &ldquo;Fine goods, cheap — for a face like yours.&rdquo;
      </p>
    </div>
  );
}

/** Snapshot of the keys currently carried (unique-key inventory). */
function ownedKeys(): ReadonlySet<string> {
  return new Set(InventoryStore.getInstance().items.map((i) => i.key));
}
"use client";

/**
 * Vendor shop modal (overhaul M3b, §2g; Part A, §2i A3) — the classic RPG
 * buy/sell screen.
 *
 * Opened by tapping the town vendor NPC (the engine's SiteManager dispatches
 * the decoupled `obsidian-interact` event; GameUI routes it here). Two tabs:
 *
 *  - **Buy** — the vendor's curated stock with prices, the player's live gold,
 *    and one-tap buying through the pure `buyItem` helper (gold check → spend
 *    → add item, with a refund guarantee if the bag rejects the add). Stock
 *    rows reflect ownership live: the inventory is unique-key, so an item
 *    already carried shows "Owned" (consumables free the slot again once used,
 *    making potions repeatably buyable). Unaffordable rows dim rather than
 *    hide — the shop is a wishlist as much as a register.
 *  - **Sell** (Part A, A3) — everything the hero carries, at exactly half the
 *    item's listed value (`sellPrice`, 1g minimum). Items currently worn on
 *    the paper doll are locked: the row shows the exact sell value with a
 *    "Worn" badge, because a vendor can never strip the hero mid-expedition.
 *    One tap sells; the gold lands instantly and the poll catches up.
 *
 * Both tabs share the live gold readout in the header, so selling visibly
 * refills the purse before the next purchase.
 */

import { useEffect, useState } from "react";
import { Coins, Lock, X } from "lucide-react";
import { CharacterStore } from "@/engine/gameState/character";
import { EQUIP_SLOTS, InventoryStore } from "@/engine/gameState/inventory";
import { RARITY_COLORS } from "@/engine/items/item";
import { VENDOR_STOCK, stockItem, buyItem, sellItem, sellPrice } from "@/engine/items/shop";

/** Which tab of the shop is on screen. */
type ShopTab = "buy" | "sell";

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
  const [tab, setTab] = useState<ShopTab>("buy");
  const [gold, setGold] = useState(() => CharacterStore.getInstance().view.gold);
  const [owned, setOwned] = useState<ReadonlySet<string>>(() => ownedKeys());
  const [carried, setCarried] = useState<ReadonlySet<string>>(() => ownedKeys());
  const [worn, setWorn] = useState<ReadonlySet<string>>(() => wornKeys());
  const [feedback, setFeedback] = useState<{ msg: string; ok: boolean } | null>(null);

  // Refresh gold + ownership + paper-doll slots while the modal is open —
  // purchases/sales happen outside React, and quest rewards can land
  // mid-shop, so poll lightly.
  useEffect(() => {
    const id = window.setInterval(refresh, 400);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function refresh(): void {
    setGold(CharacterStore.getInstance().view.gold);
    setOwned(ownedKeys());
    setCarried(ownedKeys());
    setWorn(wornKeys());
  }

  function buy(key: string, name: string, value: number): void {
    const result = buyItem(key);
    if (result.ok) {
      setFeedback({ msg: `Bought ${name} · −${value}g`, ok: true });
    } else {
      setFeedback({ msg: result.reason ?? "Purchase failed", ok: false });
    }
    refresh();
    window.setTimeout(() => setFeedback(null), 2500);
  }

  function sell(key: string, name: string): void {
    const result = sellItem(key);
    if (result.ok) {
      setFeedback({ msg: `Sold ${name} · +${result.gold}g`, ok: true });
    } else {
      setFeedback({ msg: result.reason ?? "Sale failed", ok: false });
    }
    refresh();
    window.setTimeout(() => setFeedback(null), 2500);
  }

  /** Carried items in a stable display order (by kind, then name). */
  const carriedDefs = InventoryStore.getInstance()
    .items.slice()
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));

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

      {/* Buy / Sell tabs (Part A, A3) — segmented control under the header. */}
      <div className="flex gap-1 border-b border-ash/30 px-2 py-1.5" role="tablist" aria-label="Shop tabs">
        {(
          [
            ["buy", "Buy"],
            ["sell", "Sell"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={[
              "flex-1 rounded-md px-3 py-1.5 font-mono text-[11px] font-semibold uppercase tracking-widest transition active:scale-95",
              tab === id
                ? "bg-ember/80 text-pathstone"
                : "border border-ash/25 bg-obsidian/40 text-slate-300 hover:bg-obsidian/70",
            ].join(" ")}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Feedback line — purchase/sale confirmations and refusals. */}
      {feedback && (
        <div
          className={`border-b border-ash/20 px-3 py-1.5 font-mono text-[11px] ${
            feedback.ok ? "text-emerald-300" : "text-red-300"
          }`}
        >
          {feedback.msg}
        </div>
      )}

      {/* List — scrolls inside the modal so it never fights the viewport lock. */}
      <div className="ui-scroll min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {tab === "buy" ? (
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
        ) : carriedDefs.length === 0 ? (
          <p className="px-2 py-6 text-center font-mono text-xs text-slate-400">
            Your bags are empty — go find something worth selling.
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {carriedDefs.map((def) => {
              const isWorn = worn.has(def.key);
              const price = sellPrice(def);
              return (
                <li
                  key={def.key}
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
                  {/* Exact sell value — same number sellItem() pays. */}
                  <span className="shrink-0 font-mono text-[11px] text-amber-300">{price}g</span>
                  <button
                    onClick={() => sell(def.key, def.name)}
                    disabled={isWorn}
                    title={isWorn ? "Unequip it first" : `Sell for ${price}g`}
                    className={[
                      "inline-flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-wider transition active:scale-95",
                      isWorn
                        ? "cursor-not-allowed border border-dimmed/40 bg-dimmed/20 text-dimmed/70"
                        : "bg-ember/80 text-pathstone hover:bg-ember",
                    ].join(" ")}
                  >
                    {isWorn && <Lock className="h-3 w-3" />}
                    {isWorn ? "Worn" : "Sell"}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <p className="border-t border-ash/20 px-3 py-1.5 text-center font-mono text-[10px] text-slate-500">
        {tab === "buy"
          ? "“Fine goods, cheap — for a face like yours.”"
          : "“I'll give you half its worth. Half! Don't look so hurt.”"}
      </p>
    </div>
  );
}

/** Snapshot of the keys currently carried (unique-key inventory). */
function ownedKeys(): ReadonlySet<string> {
  return new Set(InventoryStore.getInstance().items.map((i) => i.key));
}

/** Snapshot of the keys currently worn on the paper doll (sell-locked). */
function wornKeys(): ReadonlySet<string> {
  const inv = InventoryStore.getInstance();
  const keys = new Set<string>();
  for (const slot of EQUIP_SLOTS) {
    const key = inv.equipped[slot];
    if (key) keys.add(key);
  }
  return keys;
}
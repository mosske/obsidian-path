/**
 * Vendor stock + purchase helper (overhaul M3b, §2g) — pure data/logic, no
 * phaser, so the React shop modal and (indirectly) the engine can share it.
 *
 * M3b economics, kept deliberately simple:
 *  - Price = the item's listed `value` (its gold-ish worth). Selling comes
 *    with the full merchant phase; buying is the M3b slice.
 *  - The inventory is unique-key (no stacking yet), so an item already in the
 *    bag shows as Owned — consumables free the slot again once used, making
 *    potions repeatable in practice.
 *
 * The starter shop carries affordable early gear (rusty → iron tier) plus the
 * basic healing/cleansing draughts, matching the quest reward economy
 * (STARTING_GOLD 25 + the starter quest's 25 gold).
 */

import { ITEMS, type ItemDef } from "./item";
import { CharacterStore } from "../gameState/character";
import { EQUIP_SLOTS, InventoryStore } from "../gameState/inventory";

/** The vendor's curated stock (keys into ITEMS), cheapest first. */
export const VENDOR_STOCK: readonly string[] = [
  // Consumables — the bread-and-butter of early outings.
  "hearty_meal",
  "purification_draught",
  "hearty_stew",
  "veil_ward_draught",
  // Helmets.
  "leather_cap",
  "fur_hood",
  "iron_helm",
  // Body armor.
  "fur_cloak",
  "leather_vest",
  "iron_mail",
  // Weapons. (The old rusty_gladius / iron_sword / ember_brand keys were never
  // defined in ITEMS — they rendered as nothing here — so they're gone; the
  // starter melee weapons live in STARTING_GEAR instead.)
  "pilgrims_mace",
  // Ranged weapons (Milestone 4, §2h) — unlimited-ammo bows & staves.
  "oak_longbow",
  "moonlit_bow",
  "ember_staff",
  "stormcaller",
];

/** Outcome of a purchase attempt (drives the modal's feedback line). */
export interface BuyResult {
  ok: boolean;
  /** Human-readable failure reason ("Not enough gold", "Already in your bag"). */
  reason?: string;
}

/** Outcome of a sell-back attempt (drives the modal's feedback line). */
export interface SellResult {
  ok: boolean;
  /** Gold granted on a successful sale (the modal echoes it back). */
  gold?: number;
  /** Human-readable failure reason ("Equipped — unequip it first", ...). */
  reason?: string;
}

/**
 * Sell-back price (Part A, §2i A3): vendors buy at half of an item's listed
 * value, floored, with a 1g minimum so nothing is ever worthless. Pure — the
 * Sell tab renders the exact same number `sellItem` will pay.
 */
export function sellPrice(def: ItemDef): number {
  return Math.max(1, Math.floor(def.value / 2));
}

/** Look up a stock key's definition (undefined for unknown keys). */
export function stockItem(key: string): ItemDef | undefined {
  return ITEMS[key];
}

/**
 * Buy one item: checks ownership + gold, spends gold, adds the item. Refunds
 * the gold if the inventory unexpectedly rejects the add, so gold is never
 * lost to a failed purchase.
 */
export function buyItem(key: string): BuyResult {
  const def = ITEMS[key];
  if (!def) return { ok: false, reason: "Unknown item" };
  const inv = InventoryStore.getInstance();
  // Unique-key inventory: one copy per bag (consumables free the slot on use).
  if (inv.items.some((i) => i.key === key)) {
    return { ok: false, reason: "Already in your bag" };
  }
  const char = CharacterStore.getInstance();
  if (!char.spendGold(def.value)) {
    return { ok: false, reason: "Not enough gold" };
  }
  if (!inv.addItem({ ...def })) {
    char.addGold(def.value); // refund — never take gold for nothing
    return { ok: false, reason: "Could not carry that" };
  }
  return { ok: true };
}

/**
 * Sell one carried item back to the vendor (Part A, §2i A3): the mirror of
 * `buyItem` at half value. Guards:
 *  - the item must be in the bag (unique-key inventory — one copy each);
 *  - it must NOT be worn: anything occupying a paper-doll slot is locked, so
 *    a vendor can never strip the hero mid-exploration (the Sell tab shows
 *    these rows disabled with the exact reason).
 * The gold grant happens only after the bag copy is confirmed removed, so a
 * rejected sale can never duplicate an item.
 */
export function sellItem(key: string): SellResult {
  const inv = InventoryStore.getInstance();
  const def = inv.find(key) ?? ITEMS[key];
  if (!def) return { ok: false, reason: "Unknown item" };
  // Equipped guard: scan every paper-doll slot for this key.
  for (const slot of EQUIP_SLOTS) {
    if (inv.equipped[slot] === key) {
      return { ok: false, reason: "Equipped — unequip it first" };
    }
  }
  if (!inv.removeItem(key)) {
    return { ok: false, reason: "Not in your bag" };
  }
  const gold = sellPrice(def);
  CharacterStore.getInstance().addGold(gold);
  return { ok: true, gold };
}
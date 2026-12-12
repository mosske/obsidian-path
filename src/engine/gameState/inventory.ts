/**
 * Inventory store — singleton so the combat system can push loot drops in from
 * the engine and the React HUD can poll live state (same pattern as GameManager).
 *
 * Owns: owned item templates, the paper-doll equipment slots (weapon, armor,
 * helm, clothing, bag, pouch), and a stack of consumables. Consumable use
 * restores vitality through an optional player ref so healing is applied by
 * whoever owns the run; it also fires onUseConsumable(item) for feedback and
 * buff application. Pure data otherwise — no Phaser dependency.
 */
import { ITEMS, ITEM_KINDS, type ItemDef, type ItemKind } from "../items/item";

// Re-export the item-kind union so UI layers (e.g. InventoryPanel) can import it
// directly from this module instead of reaching into ../items/item.
export type { ItemKind };

/**
 * Equipable slots (consumables are never equipped). The full paper-doll set:
 * weapon + armor + the helm/clothing/bag/pouch slots the character sheet
 * renders gear into.
 */
export const EQUIP_SLOTS: readonly ItemKind[] = [
  "weapon",
  "armor",
  "helm",
  "clothing",
  "bag",
  "pouch",
];

export interface InventoryView {
  items: ItemDef[]; // owned templates, deduped by key
  equipped: Record<ItemKind, string | null>; // slot -> item key (null when empty)
  /** Distinct consumable templates on hand (for the panel's "use" list). */
  readonly consumables: readonly ItemDef[];
}

interface PlayerRefLike {
  currentVitality: number;
  maxVitality: number;
}

export class InventoryStore {
  private static instance?: InventoryStore;

  /** Owned item templates (deduped by key). */
  public items: ItemDef[] = [];
  /** Equipment slots -> currently equipped item key, or null (consumable is never equipped). */
  public equipped: Record<ItemKind, string | null> = {
    weapon: null,
    armor: null,
    helm: null,
    clothing: null,
    bag: null,
    pouch: null,
    consumable: null,
  };

  /** Ref to the run's player so consumables can restore its vitality. */
  private _playerRef?: PlayerRefLike;
  /**
   * Feedback hook fired after a consumable is used, receiving the item that was
   * consumed. The scene wires this to heal flourishes AND to applying the
   * item's temporary buff to the CharacterStore (this store stays free of
   * cross-store imports).
   */
  public onUseConsumable?: (item: ItemDef) => void;

  static getInstance(): InventoryStore {
    if (!InventoryStore.instance) {
      InventoryStore.instance = new InventoryStore();
    }
    return InventoryStore.instance;
  }

  /** Reset the singleton (tests / scene reload). */
  static reset(): void {
    InventoryStore.instance = undefined;
  }

  /** Add an item template to the owned list (idempotent by key). */
  addItem(def: ItemDef): boolean {
    if (!this.items.some((i) => i.key === def.key)) {
      this.items.push({ ...def });
      return true;
    }
    return false;
  }

  /** Remove an owned template by key. Returns whether it existed. */
  removeItem(key: string): boolean {
    const idx = this.items.findIndex((i) => i.key === key);
    if (idx >= 0) {
      this.items.splice(idx, 1);
      return true;
    }
    return false;
  }

  /** Replace the owned list wholesale (used by loadRuns / saveRun). */
  setItems(defs: ItemDef[]): void {
    this.items = defs.map((d) => ({ ...d }));
  }

  hasKey(key: string): boolean {
    return this.find(key) !== undefined;
  }

  find(key: string): ItemDef | undefined {
    return this.items.find((i) => i.key === key);
  }

  /** Distinct consumable templates on hand (as owned item templates). */
  public consumables(): readonly ItemDef[] {
    return this.items.filter((i) => i.kind === "consumable");
  }

  clear(): void {
    this.items = [];
    for (const slot of EQUIP_SLOTS) this.equipped[slot] = null;
  }

  /**
   * Full wipe for "New Game" from the Title Screen: owned items and paper-doll
   * slots return to empty (the scene's bootstrap re-grants the starter gear).
   */
  resetForNewGame(): void {
    this.clear();
  }

  /** Whether a given equip slot is free. */
  hasFreeEquipSlot(slot: ItemKind): boolean {
    return this.equipped[slot] === null;
  }

  /**
   * Equip an item into `slot`. Passing no key (or null) equips the best owned
   * template of that kind. Null is accepted so React callers can pass the
   * current slot value directly without an `?? undefined` dance.
   */
  equip(slot: ItemKind, key?: string | null): { equipped: Record<ItemKind, string | null>; item?: ItemDef } {
    this.equipped[slot] = key ?? (this.items.find((i) => i.kind === slot)?.key ?? null);
    return { equipped: { ...this.equipped }, item: this.find(this.equipped[slot] ?? "") };
  }

  /** Unequip a slot, returning the displaced item key. */
  unequip(slot: ItemKind): string | null {
    const prev = this.equipped[slot];
    this.equipped[slot] = null;
    return prev;
  }

  /**
   * Owned templates that can fill `slot` (i.e. every owned item whose `kind`
   * matches). Used by the Paper Doll's tap-to-cycle gear (Milestone 5, §2h):
   * e.g. the helm slot lists Leather Cap + Iron Helm so a tap swaps between them.
   */
  ownedForSlot(slot: ItemKind): ItemDef[] {
    return this.items.filter((i) => i.kind === slot);
  }

  /**
   * Cycle the equipped item in `slot` to the next owned template of that kind
   * (Milestone 5, §2h). With nothing equipped it equips the first owned item;
   * each further tap advances through the owned list (wrapping). With no owned
   * items the slot is cleared. Returns the newly equipped template, or null when
   * the slot ended up empty.
   */
  cycleSlot(slot: ItemKind): ItemDef | null {
    const owned = this.ownedForSlot(slot);
    if (owned.length === 0) {
      this.equipped[slot] = null;
      return null;
    }
    const current = this.equipped[slot];
    const idx = owned.findIndex((i) => i.key === current);
    const next = owned[(idx + 1) % owned.length];
    this.equipped[slot] = next.key;
    return next;
  }

  /**
   * Use a consumable by key: restore vitality via the player ref (when it
   * heals), then consume it. A consumable may heal, buff, or both — buff-only
   * items (tea, mead, draughts) are valid uses too. The onUseConsumable hook
   * receives the item so the scene can apply its temporary buff to the
   * CharacterStore and play feedback flourishes.
   */
  useConsumable(key: string): boolean {
    const item = this.find(key);
    if (!item || item.kind !== "consumable" || !item.effect) return false;
    const p = this._playerRef;
    const heal = item.effect.heal ?? 0;
    if (p && heal > 0) {
      p.currentVitality = Math.min(p.maxVitality, p.currentVitality + heal);
    }
    // Consuming the resource keeps "use" meaningful across a run.
    this.removeItem(key);
    this.onUseConsumable?.(item);
    return true;
  }

  /** Bind the run's player so consumables restore its vitality. */
  setPlayerRef(ref: PlayerRefLike | undefined): void {
    this._playerRef = ref;
  }

  // -----------------------------------------------------------------------
  // Save/load serialization (overhaul M2)
  // -----------------------------------------------------------------------

  /**
   * Export the full inventory as a plain, serializable payload for the save
   * system: every owned item template plus the equipped slots. ItemDef is
   * pure data, so this round-trips cleanly through JSON.
   */
  exportPayload(): InventoryPayload {
    return {
      items: this.items.map((i) => ({ ...i })),
      equipped: { ...this.equipped },
    };
  }

  /**
   * Restore the inventory from a save payload: replaces the owned list and
   * equipment slots wholesale. Unknown/missing fields degrade gracefully.
   */
  applyPayload(payload: InventoryPayload): void {
    if (!payload || typeof payload !== "object") return;
    this.setItems(Array.isArray(payload.items) ? payload.items : []);
    const eq = payload.equipped ?? {};
    for (const slot of EQUIP_SLOTS) {
      const key = eq[slot];
      this.equipped[slot] = typeof key === "string" && key && this.hasKey(key) ? key : null;
    }
  }

  /** Snapshot for React polling (deduped items + equipped slots + consumables). */
  get view(): InventoryView {
    return {
      items: [...this.items],
      equipped: { ...this.equipped },
      consumables: this.consumables(),
    };
  }
}

/**
 * Serializable inventory payload for the save system (overhaul M2): owned item
 * templates + equipped slots. Pure data — round-trips through JSON.
 */
export interface InventoryPayload {
  items: ItemDef[];
  equipped: Partial<Record<ItemKind, string | null>>;
}

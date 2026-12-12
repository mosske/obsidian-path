/**
 * Pending-load intent (overhaul M2).
 *
 * The Title Screen's "Load Game" flow picks a save BEFORE the Phaser scene
 * exists (the game boots after the choice). This tiny module carries that
 * choice across the boundary: the UI sets the intent, and the scene consumes
 * it at the end of create() to restore the save through the exact same
 * apply-path the in-game `obsidian-load-request` event uses.
 *
 * Deliberately module-scope + SSR-safe: the value is only ever set/read from
 * client code (UI effects / scene create), never during prerender.
 */

let pendingLoadId: string | null = null;

/** Remember a save id to load as soon as the game scene finishes booting. */
export function setPendingLoad(id: string | null): void {
  pendingLoadId = id;
}

/** Read-and-clear the pending load intent (one-shot). */
export function consumePendingLoad(): string | null {
  const id = pendingLoadId;
  pendingLoadId = null;
  return id;
}
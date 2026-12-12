/**
 * World-input gate (Milestone 4, §2h) — a tiny shared switch between the React
 * UI layer and the Phaser scene.
 *
 * While any modal (Paper Doll, Inventory, Shop, Quest, Rest, Save/Load, Settings)
 * is open, `GameUI` flips this OFF so the scene's pointer handler and the
 * on-screen touch controls ignore world taps — you can't accidentally walk,
 * swing, or talk to an NPC *through* an open panel. The gate is a plain module
 * (no Phaser, no React) so both sides import it without cycles, mirroring the
 * `townState` / `quests` singletons.
 */

let worldInputEnabled = true;

/** Enable/disable world input (called by GameUI as modals open/close). */
export function setWorldInputEnabled(enabled: boolean): void {
  worldInputEnabled = enabled;
}

/** True while world taps/steps should be accepted (no modal open). */
export function isWorldInputEnabled(): boolean {
  return worldInputEnabled;
}
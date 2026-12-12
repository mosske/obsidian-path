/**
 * Minimal quest system (overhaul M3b, §2g) — one tracked objective at a time,
 * the smallest slice that makes the world feel alive: the starter quest
 * ("cull the rats") with an XP + gold reward.
 *
 * Pure engine-side logic (no phaser, no React): the scene feeds kill/collect
 * events through `notifyKill`/`notifyCollect`, the CombatSystem's kill hook
 * drives `notifyKill`, and the React HUD/modal layer polls `view()` (the
 * codebase's established polling pattern) plus the `obsidian-quest-update`
 * window event for immediacy.
 *
 * Deliberately scoped for M3b:
 *  - ONE quest slot (the starter quest). A quest log with parallel quests is
 *    §2e's future phase.
 *  - Objectives are "kill <flavor>" or "collect <item key>" — both modeled,
 *    only the kill flavor is wired in M3b (the starter quest is a kill quest;
 *    collect hooks arrive with collect quests).
 *  - Completion is automatic at count: the reward (XP + gold) is granted
 *    immediately. "Return to the quest giver" follow-ups come with the quest
 *    log.
 *
 * The state is serializable (`exportPayload`/`applyPayload`) so it rides
 * named saves as an additive optional field; old saves simply restore no
 * quest. Kept phaser-free so the statically-imported Title Screen can reset
 * it on New Game without pulling the engine into the SSR graph.
 */

import { CharacterStore } from "./character";

/** What the objective counts toward. */
export type QuestObjectiveKind = "kill" | "collect";

/** A quest definition — pure data. */
export interface QuestDef {
  id: string;
  title: string;
  /** Flavor text the quest giver speaks (shown in the dialog). */
  description: string;
  /** Which activity progresses the quest. */
  objective: QuestObjectiveKind;
  /** Enemy flavor key for kill quests ("rat"), item key for collect quests. */
  targetKey: string;
  /** How many kills/collects complete the quest. */
  count: number;
  /** Payoff granted automatically on completion. */
  reward: { xp: number; gold: number };
}

/** The M3 quest table. */
export const QUESTS: Record<string, QuestDef> = {
  starter: {
    id: "starter",
    title: "Cull the Rats",
    description:
      "Giant rats breed in the outskirts and grow bold by the day. Slay 5 of them and the hamlet will owe you gold — and its gratitude.",
    objective: "kill",
    targetKey: "rat",
    count: 5,
    reward: { xp: 20, gold: 25 },
  },
};

/** Serializable quest progress (rides saves). */
export interface QuestPayload {
  id: string;
  progress: number;
  completed: boolean;
}

/** View snapshot for the React HUD / dialogs (labels resolved UI-side). */
export interface QuestView {
  id: string;
  title: string;
  description: string;
  objective: QuestObjectiveKind;
  /** Raw target key — the UI maps it to a display name (enemy/item tables). */
  targetKey: string;
  progress: number;
  count: number;
  completed: boolean;
  reward: { xp: number; gold: number };
}

/** Window event fired on every quest state change (accepted/progress/completed). */
export const QUEST_UPDATE_EVENT = "obsidian-quest-update";

class QuestSystemStore {
  /** The single active quest slot (null = nothing accepted yet). */
  private payload: QuestPayload | null = null;

  /** Current progress (copy), or null when no quest is active. */
  public get active(): QuestPayload | null {
    return this.payload ? { ...this.payload } : null;
  }

  /**
   * Accept a quest into the single slot. Returns false when the id is
   * unknown or a quest already occupies the slot.
   */
  public start(id: string): boolean {
    const def = QUESTS[id];
    if (!def || this.payload) return false;
    this.payload = { id, progress: 0, completed: false };
    this.emit();
    return true;
  }

  /** Feed a kill (the CombatSystem's kill hook calls this with the flavor key). */
  public notifyKill(flavorKey: string): void {
    this.progressOn("kill", flavorKey);
  }

  /** Feed a collect (wired when collect quests arrive; unused in M3b). */
  public notifyCollect(itemKey: string): void {
    this.progressOn("collect", itemKey);
  }

  /** Apply one progress tick if it matches the active objective. */
  private progressOn(kind: QuestObjectiveKind, key: string): void {
    if (!this.payload) return;
    const def = QUESTS[this.payload.id];
    if (!def || this.payload.completed) return;
    if (def.objective !== kind || def.targetKey !== key) return;
    this.payload.progress = Math.min(def.count, this.payload.progress + 1);
    if (this.payload.progress >= def.count) this.complete(def);
    this.emit();
  }

  /** Grant the reward and mark the quest done (called once, at count). */
  private complete(def: QuestDef): void {
    if (!this.payload) return;
    this.payload.completed = true;
    const char = CharacterStore.getInstance();
    char.addGold(def.reward.gold);
    char.addXp(def.reward.xp);
  }

  /** HUD/dialog view of the active quest, or null. */
  public view(): QuestView | null {
    if (!this.payload) return null;
    const def = QUESTS[this.payload.id];
    if (!def) return null;
    return {
      id: def.id,
      title: def.title,
      description: def.description,
      objective: def.objective,
      targetKey: def.targetKey,
      progress: this.payload.progress,
      count: def.count,
      completed: this.payload.completed,
      reward: { ...def.reward },
    };
  }

  /** Save-payload form (undefined when no quest is active). */
  public exportPayload(): QuestPayload | undefined {
    return this.payload ? { ...this.payload } : undefined;
  }

  /** Restore from a save payload (a missing payload clears the slot). */
  public applyPayload(p: QuestPayload | undefined): void {
    if (!p || !QUESTS[p.id]) {
      this.payload = null;
    } else {
      this.payload = {
        id: p.id,
        progress: Math.max(0, Math.min(QUESTS[p.id].count, Math.floor(p.progress ?? 0))),
        completed: !!p.completed,
      };
    }
    this.emit();
  }

  /** Clear the slot (New Game flow — TitleScreen calls this). */
  public reset(): void {
    this.payload = null;
    this.emit();
  }

  /** Broadcast a state change so React layers refresh immediately. */
  private emit(): void {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(QUEST_UPDATE_EVENT));
    }
  }
}

/** Process-wide singleton (pure state — safe from any client graph). */
let store = new QuestSystemStore();
export function getQuestSystem(): QuestSystemStore {
  return store;
}
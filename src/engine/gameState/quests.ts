/**
 * Quest system (overhaul M3b, §2g; Part A, §2i A4) — a quest REGISTRY with a
 * journal, replacing the M3b single-slot experiment.
 *
 * Pure engine-side logic (no phaser, no React): the scene feeds kill/collect
 * events through `notifyKill`/`notifyCollect`, the CombatSystem's kill hook
 * drives `notifyKill`, and the React HUD/modal layer polls `view()`/`journal()`
 * plus the `obsidian-quest-update` window event for immediacy.
 *
 * Model (Part A, A4):
 *  - Every quest in `QUESTS` starts **available**. Accepting one (`start`)
 *    tracks it and makes it the **active** quest — the only one that
 *    progresses on kills/collects and the one the minimap's gold wayfinding
 *    marker tracks (`view()`).
 *  - `setActive(id)` switches which tracked quest is active; `dropQuest(id)`
 *    untracks it (progress resets, the elder re-offers it afterwards).
 *  - Completion is automatic at count: the reward (XP + gold) is granted and
 *    the entry moves to the journal's Completed tab.
 *
 * Serialization is ADDITIVE and backward compatible:
 *  - `exportPayload`/`applyPayload` keep the legacy M3b single-slot shape
 *    (`quest?: QuestPayload` on the save), so old saves still restore.
 *  - `exportRegistryPayload`/`applyRegistryPayload` ride a newer optional
 *    save field (`questRegistry`); when present it wins, and a missing
 *    registry falls back to the legacy payload (or clears the journal).
 *
 * Kept phaser-free so the statically-imported Title Screen can reset it on
 * New Game without pulling the engine into the SSR graph.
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

/** The quest table. */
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

/**
 * Lifecycle of one quest entry:
 *  - `available` — not accepted; the elder offers it.
 *  - `tracked`   — accepted and listed in the journal's Current tab.
 *  - `completed` — objective met, reward granted; journal's Completed tab.
 */
export type QuestState = "available" | "tracked" | "completed";

/** One quest's run state (the registry's row). */
export interface QuestEntry {
  id: string;
  state: QuestState;
  /** Kills/collects landed so far (only the ACTIVE tracked quest progresses). */
  progress: number;
  /** Times dropped — drives the elder's "you left us hanging" re-offer flavor. */
  drops: number;
}

/** Legacy M3b single-slot progress (rides saves written before the registry). */
export interface QuestPayload {
  id: string;
  progress: number;
  completed: boolean;
}

/** Registry save payload (Part A, A4) — additive optional save field. */
export interface QuestRegistryPayload {
  /** Every entry the run has touched (available entries are not serialized). */
  entries: QuestEntry[];
  /** The active quest (must be tracked or completed); null when none. */
  activeId: string | null;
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

/** Journal snapshot for the Quest Journal modal (Part A, A4). */
export interface QuestJournalView {
  /** Tracked quests (the Current tab); the active one first. */
  current: QuestView[];
  /** Finished quests (the Completed tab). */
  completed: QuestView[];
  /** Which tracked quest is currently progressing + driving wayfinding. */
  activeId: string | null;
}

/** Window event fired on every quest state change (accepted/progress/completed). */
export const QUEST_UPDATE_EVENT = "obsidian-quest-update";

class QuestSystemStore {
  /** id -> entry; seeded from QUESTS (everything available). */
  private entries = new Map<string, QuestEntry>();
  /** The quest that progresses + drives the wayfinding marker. */
  private activeId: string | null = null;

  constructor() {
    this.seed();
  }

  /** Reset every entry to available (New Game / pre-restore boot). */
  private seed(): void {
    this.entries.clear();
    for (const id of Object.keys(QUESTS)) {
      this.entries.set(id, { id, state: "available", progress: 0, drops: 0 });
    }
    this.activeId = null;
  }

  /**
   * The active quest in the legacy payload shape, or null when nothing is
   * actively tracked. Kept for old callers (SiteManager's beacon, saves).
   */
  public get active(): QuestPayload | null {
    if (!this.activeId) return null;
    const e = this.entries.get(this.activeId);
    if (!e || e.state !== "tracked") return null;
    return { id: e.id, progress: e.progress, completed: false };
  }

  /** Raw copy of one entry (QuestDialog needs state + drops), or null. */
  public entry(id: string): QuestEntry | null {
    const e = this.entries.get(id);
    return e ? { ...e } : null;
  }

  /** True while at least one quest is tracked (journal's Current tab). */
  public hasTracked(): boolean {
    for (const e of this.entries.values()) {
      if (e.state === "tracked") return true;
    }
    return false;
  }

  /**
   * Accept a quest: available → tracked + active. Re-accepting an already
   * tracked quest simply makes it active. Returns false for unknown ids and
   * completed quests (those are finished — the elder only thanks you).
   */
  public start(id: string): boolean {
    const def = QUESTS[id];
    const e = this.entries.get(id);
    if (!def || !e || e.state === "completed") return false;
    if (e.state === "available") {
      e.state = "tracked";
      e.progress = 0;
    }
    this.activeId = id;
    this.emit();
    return true;
  }

  /** Switch the active quest to another tracked one (journal "Set Active"). */
  public setActive(id: string): boolean {
    const e = this.entries.get(id);
    if (!e || e.state !== "tracked") return false;
    this.activeId = id;
    this.emit();
    return true;
  }

  /**
   * Drop a tracked quest (journal "Drop"): it untracks, resets progress, and
   * counts as a drop so the elder's re-offer can acknowledge it.
   */
  public dropQuest(id: string): boolean {
    const e = this.entries.get(id);
    if (!e || e.state !== "tracked") return false;
    e.state = "available";
    e.progress = 0;
    e.drops += 1;
    if (this.activeId === id) this.activeId = null;
    this.emit();
    return true;
  }

  /** Feed a kill (the CombatSystem's kill hook calls this with the flavor key). */
  public notifyKill(flavorKey: string): void {
    this.progressOn("kill", flavorKey);
  }

  /** Feed a collect (wired when collect quests arrive). */
  public notifyCollect(itemKey: string): void {
    this.progressOn("collect", itemKey);
  }

  /** Apply one progress tick — ONLY to the active tracked quest. */
  private progressOn(kind: QuestObjectiveKind, key: string): void {
    if (!this.activeId) return;
    const e = this.entries.get(this.activeId);
    if (!e || e.state !== "tracked") return;
    const def = QUESTS[e.id];
    if (!def) return;
    if (def.objective !== kind || def.targetKey !== key) return;
    e.progress = Math.min(def.count, e.progress + 1);
    if (e.progress >= def.count) this.complete(e, def);
    this.emit();
  }

  /** Grant the reward and move the entry to Completed (called once, at count). */
  private complete(e: QuestEntry, def: QuestDef): void {
    e.state = "completed";
    e.progress = def.count;
    const char = CharacterStore.getInstance();
    char.addGold(def.reward.gold);
    char.addXp(def.reward.xp);
    // activeId deliberately KEEPS pointing at the finished quest: the HUD
    // needs view() to report the completion (toast), and wayfinding skips
    // completed quests on its own.
  }

  /** HUD/dialog view of the ACTIVE quest (any state), or null. */
  public view(): QuestView | null {
    if (!this.activeId) return null;
    const e = this.entries.get(this.activeId);
    if (!e) return null;
    return this.viewFor(e);
  }

  /** Journal snapshot for the Quest Journal modal. */
  public journal(): QuestJournalView {
    const current: QuestView[] = [];
    const completed: QuestView[] = [];
    for (const e of this.entries.values()) {
      if (!QUESTS[e.id]) continue;
      const v = this.viewFor(e);
      if (!v) continue;
      if (e.state === "tracked") current.push(v);
      else if (e.state === "completed") completed.push(v);
    }
    // Active first, then alphabetical — a stable, predictable order.
    current.sort((a, b) => {
      const aa = a.id === this.activeId ? 0 : 1;
      const bb = b.id === this.activeId ? 0 : 1;
      return aa - bb || a.id.localeCompare(b.id);
    });
    completed.sort((a, b) => a.id.localeCompare(b.id));
    return { current, completed, activeId: this.activeId };
  }

  /** Build a QuestView from an entry (labels resolved UI-side). */
  private viewFor(e: QuestEntry): QuestView | null {
    const def = QUESTS[e.id];
    if (!def) return null;
    return {
      id: def.id,
      title: def.title,
      description: def.description,
      objective: def.objective,
      targetKey: def.targetKey,
      progress: e.progress,
      count: def.count,
      completed: e.state === "completed",
      reward: { ...def.reward },
    };
  }

  /**
   * Legacy save-payload form (the active quest, old single-slot shape).
   * Mirrors whatever is active so pre-registry readers still see something.
   */
  public exportPayload(): QuestPayload | undefined {
    if (!this.activeId) return undefined;
    const e = this.entries.get(this.activeId);
    if (!e) return undefined;
    return { id: e.id, progress: e.progress, completed: e.state === "completed" };
  }

  /** Registry save payload (Part A, A4) — undefined when nothing was touched. */
  public exportRegistryPayload(): QuestRegistryPayload | undefined {
    const entries: QuestEntry[] = [];
    for (const e of this.entries.values()) {
      if (e.state !== "available") entries.push({ ...e });
    }
    if (!entries.length) return undefined;
    return { entries, activeId: this.activeId };
  }

  /**
   * Legacy restore path (pre-registry saves): one quest in hand. A missing
   * payload clears the journal (New Game / pre-M3b saves).
   */
  public applyPayload(p: QuestPayload | undefined): void {
    this.seed();
    if (p && QUESTS[p.id]) {
      const def = QUESTS[p.id];
      const e = this.entries.get(p.id)!;
      e.progress = Math.max(0, Math.min(def.count, Math.floor(p.progress ?? 0)));
      e.state = p.completed ? "completed" : "tracked";
      this.activeId = p.id;
    }
    this.emit();
  }

  /**
   * Registry restore path (Part A, A4). Unknown ids are skipped, progress is
   * clamped, and a dangling activeId falls back to null. A completed entry
   * keeps its progress pinned at count.
   */
  public applyRegistryPayload(p: QuestRegistryPayload | undefined): void {
    this.seed();
    if (p && Array.isArray(p.entries)) {
      for (const raw of p.entries) {
        if (!raw || typeof raw.id !== "string") continue;
        const def = QUESTS[raw.id];
        const e = this.entries.get(raw.id);
        if (!def || !e) continue;
        e.drops = Math.max(0, Math.floor(raw.drops ?? 0));
        if (raw.state === "completed") {
          e.state = "completed";
          e.progress = def.count;
        } else if (raw.state === "tracked") {
          e.state = "tracked";
          e.progress = Math.max(0, Math.min(def.count, Math.floor(raw.progress ?? 0)));
        }
        // "available" (and anything unrecognized) stays available.
      }
      const aid = typeof p.activeId === "string" ? p.activeId : null;
      const ae = aid ? this.entries.get(aid) : undefined;
      // The active quest must exist and not be available; a completed active
      // entry is kept so the HUD can still report the completion.
      this.activeId = ae && ae.state !== "available" ? aid : null;
    }
    this.emit();
  }

  /** Clear everything (New Game flow — TitleScreen calls this). */
  public reset(): void {
    this.seed();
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
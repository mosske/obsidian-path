"use client";

/**
 * Quest-giver dialog (overhaul M3b, §2g) — the classic RPG NPC exchange.
 *
 * Opened by tapping the town elder (the engine's SiteManager dispatches the
 * decoupled `obsidian-interact` event; GameUI routes it here). Shows one of
 * three states, driven live by the pure QuestSystem store:
 *
 *  1. **Offer** — no quest held: the quest's pitch (title, flavor, reward) and
 *     an Accept button that fills the single quest slot.
 *  2. **In progress** — the objective checklist ("Slay 3 / 5 rats") with a
 *     progress bar; completion is automatic at count (the reward is granted
 *     the moment the last target falls).
 *  3. **Done** — a thank-you from the giver once the quest is complete.
 *
 * Subscribes to the `obsidian-quest-update` event (plus a light poll as a
 * backstop), so kills landing in the world update this dialog in real time.
 */

import { useEffect, useState } from "react";
import { Check, ScrollText, Swords, X } from "lucide-react";
import {
  getQuestSystem,
  QUESTS,
  QUEST_UPDATE_EVENT,
  type QuestView,
} from "@/engine/gameState/quests";

export function QuestDialog({
  className,
  giverName,
  questId,
  onClose,
}: {
  className?: string;
  /** Display name of the giver (e.g. "Elder Rowan"). */
  giverName: string;
  /** Quest id this NPC offers (parsed from the NPC's stable id). */
  questId: string;
  onClose: () => void;
}) {
  const [active, setActive] = useState(() => getQuestSystem().active);
  const [view, setView] = useState<QuestView | null>(() => getQuestSystem().view());

  // Live updates: the quest event fires on accept/progress/complete; the poll
  // is a cheap backstop (e.g. a reward landing while this dialog is closed).
  useEffect(() => {
    const refresh = (): void => {
      setActive(getQuestSystem().active);
      setView(getQuestSystem().view());
    };
    window.addEventListener(QUEST_UPDATE_EVENT, refresh);
    const id = window.setInterval(refresh, 1000);
    return () => {
      window.removeEventListener(QUEST_UPDATE_EVENT, refresh);
      window.clearInterval(id);
    };
  }, []);

  const def = QUESTS[questId];
  // A different quest occupying the single slot (M3b carries one at a time).
  const otherQuest = active !== null && active.id !== questId;
  const mine = view !== null && view.id === questId && active?.id === questId;

  function accept(): void {
    getQuestSystem().start(questId);
  }

  return (
    <div
      className={`flex max-h-[88dvh] flex-col overflow-hidden rounded-md border border-ash/60 bg-pathstone/95 backdrop-blur ${className ?? ""}`}
    >
      {/* Header: giver name + close. */}
      <div className="flex items-center justify-between gap-2 border-b border-ash/30 px-3 py-2.5">
        <p className="min-w-0 truncate font-mono text-sm font-semibold text-slate-100">
          {giverName}
        </p>
        <button
          onClick={onClose}
          aria-label="Close dialog"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-300 transition hover:bg-pathstone active:scale-95"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="ui-scroll min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {def === undefined ? (
          <p className="font-mono text-xs text-slate-400">
            &ldquo;I have nothing to ask of you, traveler.&rdquo;
          </p>
        ) : otherQuest ? (
          /* Another quest holds the single slot. */
          <p className="font-mono text-xs leading-relaxed text-slate-300">
            &ldquo;You already carry a task for us, traveler. Finish that one
            first, then come back.&rdquo;
          </p>
        ) : mine && view?.completed ? (
          /* Completed — the giver's thanks. */
          <div className="flex flex-col gap-2">
            <p className="flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-widest text-emerald-300">
              <Check className="h-3.5 w-3.5" /> Quest complete
            </p>
            <p className="font-mono text-xs leading-relaxed text-slate-300">
              &ldquo;You&rsquo;ve done us all a great service. The hamlet&rsquo;s
              gold is yours — and its gratitude too.&rdquo;
            </p>
            <p className="font-mono text-[11px] text-amber-300">
              Reward claimed: +{view.reward.xp} XP · +{view.reward.gold}g
            </p>
          </div>
        ) : mine && view ? (
          /* In progress — the objective checklist. */
          <div className="flex flex-col gap-2.5">
            <p className="font-mono text-xs font-semibold uppercase tracking-widest text-amber-200">
              {view.title}
            </p>
            <p className="font-mono text-xs leading-relaxed text-slate-300">
              {view.description}
            </p>
            <div className="rounded-md border border-ash/25 bg-obsidian/40 px-2.5 py-2">
              <p className="flex items-center gap-1.5 font-mono text-[11px] text-slate-200">
                <Swords className="h-3.5 w-3.5 shrink-0 text-ember" />
                {view.objective === "kill" ? "Slay" : "Collect"} {view.count}{" "}
                <span className="text-ember">{view.targetKey}</span>
                {view.count > 1 ? "s" : ""}
                <span className="ml-auto text-slate-400">
                  {view.progress} / {view.count}
                </span>
              </p>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-obsidian">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-ember to-amber-300 transition-all"
                  style={{ width: `${(view.progress / view.count) * 100}%` }}
                />
              </div>
            </div>
            <p className="font-mono text-[11px] text-slate-500">
              The reward is yours the moment the last one falls.
            </p>
          </div>
        ) : (
          /* The offer. */
          <div className="flex flex-col gap-2.5">
            <p className="flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-widest text-amber-200">
              <ScrollText className="h-3.5 w-3.5" /> {def.title}
            </p>
            <p className="font-mono text-xs leading-relaxed text-slate-300">
              &ldquo;{def.description}&rdquo;
            </p>
            <p className="font-mono text-[11px] text-slate-400">
              Objective: {def.objective === "kill" ? "Slay" : "Collect"} {def.count}{" "}
              {def.targetKey}
              {def.count > 1 ? "s" : ""} · Reward:{" "}
              <span className="text-amber-300">
                +{def.reward.xp} XP · +{def.reward.gold}g
              </span>
            </p>
            <button
              onClick={accept}
              className="mt-1 rounded-md bg-ember/80 px-3 py-2 font-mono text-xs font-semibold uppercase tracking-widest text-pathstone transition hover:bg-ember active:scale-95"
            >
              Accept Quest
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
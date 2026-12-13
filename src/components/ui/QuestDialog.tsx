"use client";

/**
 * Quest-giver dialog (overhaul M3b, §2g; Part A, §2i A4) — the classic RPG
 * NPC exchange, now backed by the quest REGISTRY.
 *
 * Opened by tapping the town elder (the engine's SiteManager dispatches the
 * decoupled `obsidian-interact` event; GameUI routes it here). Shows one of
 * three states for THIS elder's quest, driven live by the pure store:
 *
 *  1. **Offer** — the quest is available: the pitch (title, flavor, reward)
 *     and an Accept button that tracks it and makes it the active quest.
 *     Dropped quests come back here too — with a "you left us hanging" line
 *     when the entry records previous drops.
 *  2. **In progress** — the quest is tracked: the objective checklist with a
 *     progress bar. If it isn't the ACTIVE quest, a note points at the
 *     journal's Set Active button (only the active quest progresses).
 *  3. **Done** — a thank-you once the quest is complete.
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
  type QuestEntry,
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
  const [entry, setEntry] = useState<QuestEntry | null>(() => getQuestSystem().entry(questId));
  const [view, setView] = useState<QuestView | null>(() => getQuestSystem().view());

  // Live updates: the quest event fires on accept/progress/complete; the poll
  // is a cheap backstop (e.g. a reward landing while this dialog is closed).
  useEffect(() => {
    const refresh = (): void => {
      setEntry(getQuestSystem().entry(questId));
      setView(getQuestSystem().view());
    };
    window.addEventListener(QUEST_UPDATE_EVENT, refresh);
    const id = window.setInterval(refresh, 1000);
    return () => {
      window.removeEventListener(QUEST_UPDATE_EVENT, refresh);
      window.clearInterval(id);
    };
  }, [questId]);

  const def = QUESTS[questId];
  const tracked = entry?.state === "tracked";
  const completed = entry?.state === "completed";
  // This dialog's quest is the one currently progressing (view() = active).
  const mine = view?.id === questId;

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
        ) : completed ? (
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
              Reward claimed: +{def.reward.xp} XP · +{def.reward.gold}g
            </p>
          </div>
        ) : tracked ? (
          /* Tracked — the objective checklist (active or parked in journal). */
          <div className="flex flex-col gap-2.5">
            <p className="font-mono text-xs font-semibold uppercase tracking-widest text-amber-200">
              {def.title}
            </p>
            <p className="font-mono text-xs leading-relaxed text-slate-300">
              {def.description}
            </p>
            <div className="rounded-md border border-ash/25 bg-obsidian/40 px-2.5 py-2">
              <p className="flex items-center gap-1.5 font-mono text-[11px] text-slate-200">
                <Swords className="h-3.5 w-3.5 shrink-0 text-ember" />
                {def.objective === "kill" ? "Slay" : "Collect"} {def.count}{" "}
                <span className="text-ember">{def.targetKey}</span>
                {def.count > 1 ? "s" : ""}
                <span className="ml-auto text-slate-400">
                  {entry?.progress ?? 0} / {def.count}
                </span>
              </p>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-obsidian">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-ember to-amber-300 transition-all"
                  style={{ width: `${((entry?.progress ?? 0) / def.count) * 100}%` }}
                />
              </div>
            </div>
            {mine ? (
              <p className="font-mono text-[11px] text-slate-500">
                The reward is yours the moment the last one falls.
              </p>
            ) : (
              <p className="font-mono text-[11px] text-slate-500">
                You carry this task, but another is active — open your journal
                to set this one active.
              </p>
            )}
          </div>
        ) : (
          /* The offer (fresh, or the elder re-offering a dropped quest). */
          <div className="flex flex-col gap-2.5">
            <p className="flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-widest text-amber-200">
              <ScrollText className="h-3.5 w-3.5" /> {def.title}
            </p>
            <p className="font-mono text-xs leading-relaxed text-slate-300">
              {(entry?.drops ?? 0) > 0
                ? `“You left our ${def.targetKey} business unfinished, traveler. Care to finish it now?”`
                : `“${def.description}”`}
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
              {(entry?.drops ?? 0) > 0 ? "Take It Back Up" : "Accept Quest"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
"use client";

/**
 * Quest Journal modal (Part A, §2i A4) — the clickable quest log.
 *
 * Opened by tapping the quest tracker chip in the HUD (GameUI routes it
 * here). Two tabs, driven live by the pure QuestSystem registry:
 *
 *  - **Current** — every tracked quest with its objective checklist and
 *    progress bar. The active quest (the one progressing + driving the
 *    minimap's gold marker) wears an "Active" badge; the others offer
 *    "Set Active" to take the slot, and every row offers "Drop" to untrack
 *    it (the elder re-offers dropped quests afterwards).
 *  - **Completed** — finished quests with their claimed rewards, so the
 *    hamlet's ledger reads like a real RPG journal.
 *
 * Subscribes to `obsidian-quest-update` (plus a light poll as a backstop), so
 * kills landing in the world update this journal in real time.
 */

import { useEffect, useState } from "react";
import { Check, ScrollText, Swords, X } from "lucide-react";
import {
  getQuestSystem,
  QUEST_UPDATE_EVENT,
  type QuestJournalView,
  type QuestView,
} from "@/engine/gameState/quests";

/** Which tab of the journal is on screen. */
type JournalTab = "current" | "completed";

export function QuestJournal({
  className,
  onClose,
}: {
  className?: string;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<JournalTab>("current");
  const [journal, setJournal] = useState<QuestJournalView>(() => getQuestSystem().journal());

  // Live updates: the quest event fires on accept/progress/complete/set/drop;
  // the poll is a cheap backstop (e.g. a reward landing while this is closed).
  useEffect(() => {
    const refresh = (): void => setJournal(getQuestSystem().journal());
    window.addEventListener(QUEST_UPDATE_EVENT, refresh);
    const id = window.setInterval(refresh, 1000);
    return () => {
      window.removeEventListener(QUEST_UPDATE_EVENT, refresh);
      window.clearInterval(id);
    };
  }, []);

  function setActive(id: string): void {
    getQuestSystem().setActive(id);
  }

  function drop(id: string): void {
    getQuestSystem().dropQuest(id);
  }

  const rows = tab === "current" ? journal.current : journal.completed;

  return (
    <div
      className={`flex max-h-[88dvh] flex-col overflow-hidden rounded-md border border-ash/60 bg-pathstone/95 backdrop-blur ${className ?? ""}`}
    >
      {/* Header: journal title + close. */}
      <div className="flex items-center justify-between gap-2 border-b border-ash/30 px-3 py-2.5">
        <p className="flex min-w-0 items-center gap-1.5 font-mono text-sm font-semibold text-slate-100">
          <ScrollText className="h-4 w-4 shrink-0 text-amber-300" />
          <span className="truncate">Quest Journal</span>
        </p>
        <button
          onClick={onClose}
          aria-label="Close journal"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-300 transition hover:bg-pathstone active:scale-95"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Current / Completed tabs — segmented control under the header. */}
      <div className="flex gap-1 border-b border-ash/30 px-2 py-1.5" role="tablist" aria-label="Journal tabs">
        {(
          [
            ["current", `Current (${journal.current.length})`],
            ["completed", `Completed (${journal.completed.length})`],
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

      {/* Rows — scroll inside the modal so it never fights the viewport lock. */}
      <div className="ui-scroll min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {rows.length === 0 ? (
          <p className="px-2 py-6 text-center font-mono text-xs text-slate-400">
            {tab === "current"
              ? "No quests carried. The elder has work for a capable traveler."
              : "Nothing finished yet — the hamlet is still waiting."}
          </p>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {rows.map((q) => (
              <QuestRow
                key={q.id}
                quest={q}
                active={tab === "current" && journal.activeId === q.id}
                onSetActive={setActive}
                onDrop={drop}
              />
            ))}
          </ul>
        )}
      </div>

      <p className="border-t border-ash/20 px-3 py-1.5 text-center font-mono text-[10px] text-slate-500">
        &ldquo;Write it down, and the deed is half done.&rdquo;
      </p>
    </div>
  );
}

/** One journal row: title, objective checklist, progress, and its actions. */
function QuestRow({
  quest,
  active,
  onSetActive,
  onDrop,
}: {
  quest: QuestView;
  active: boolean;
  onSetActive: (id: string) => void;
  onDrop: (id: string) => void;
}) {
  return (
    <li className="flex flex-col gap-2 rounded-md border border-ash/25 bg-obsidian/40 px-2.5 py-2.5">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 font-mono text-xs font-semibold uppercase tracking-widest text-amber-200">
          {quest.title}
        </p>
        {active && (
          <span className="shrink-0 rounded-full border border-emerald-500/40 bg-emerald-950/50 px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest text-emerald-300">
            Active
          </span>
        )}
        {quest.completed && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-950/50 px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest text-emerald-300">
            <Check className="h-3 w-3" /> Done
          </span>
        )}
      </div>

      <p className="font-mono text-[11px] leading-relaxed text-slate-300">{quest.description}</p>

      <div className="rounded-md border border-ash/25 bg-obsidian/40 px-2.5 py-2">
        <p className="flex items-center gap-1.5 font-mono text-[11px] text-slate-200">
          <Swords className="h-3.5 w-3.5 shrink-0 text-ember" />
          {quest.objective === "kill" ? "Slay" : "Collect"} {quest.count}{" "}
          <span className="text-ember">{quest.targetKey}</span>
          {quest.count > 1 ? "s" : ""}
          <span className="ml-auto text-slate-400">
            {quest.progress} / {quest.count}
          </span>
        </p>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-obsidian">
          <div
            className="h-full rounded-full bg-gradient-to-r from-ember to-amber-300 transition-all"
            style={{ width: `${(quest.progress / quest.count) * 100}%` }}
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-2">
        <p className="font-mono text-[10px] text-slate-500">
          Reward: <span className="text-amber-300">+{quest.reward.xp} XP · +{quest.reward.gold}g</span>
        </p>
        {!quest.completed && (
          <div className="flex gap-1.5">
            {!active && (
              <button
                onClick={() => onSetActive(quest.id)}
                className="rounded-md bg-ember/80 px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-pathstone transition hover:bg-ember active:scale-95"
              >
                Set Active
              </button>
            )}
            <button
              onClick={() => onDrop(quest.id)}
              className="rounded-md border border-red-500/40 bg-red-950/40 px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-red-300 transition hover:bg-red-950/70 active:scale-95"
            >
              Drop
            </button>
          </div>
        )}
      </div>
    </li>
  );
}
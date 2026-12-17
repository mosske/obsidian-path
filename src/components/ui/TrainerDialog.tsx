"use client";

/**
 * Combat-trainer dialog (tutorial yard) — Sergeant Corwin's brief on hitting
 * things, with an explicit skip path.
 *
 * Opened by tapping the trainer NPC in the tutorial glade (the engine's
 * SiteManager dispatches the decoupled `obsidian-interact` event; GameUI
 * routes it here). The dummies east of the yard are practice and fully
 * optional: every tip ends with the reminder that the portal disc through
 * the north gate goes straight to the first town, whenever the player wants.
 *
 * Pure display — no engine state, just tips and a close button.
 */

import { Swords, X } from "lucide-react";

/** The sergeant's brief: four short tips + the skip path to the portal. */
const TIPS: { title: string; body: string }[] = [
  {
    title: "Strike",
    body: "Tap (or click) a foe to attack it. You auto-turn to the nearest one — no fiddly aiming.",
  },
  {
    title: "Move",
    body: "Tap an adjacent empty tile (or » / Shift) to reposition. Moving costs your turn, so commit.",
  },
  {
    title: "Timing",
    body: "Watch the turn-order bar at the top — the highlighted figure acts next. Foe winding up a heavy hit? Step out of the ring before it lands.",
  },
  {
    title: "Practice",
    body: "The straw dummies east of here never strike back — swing on them to learn the rhythm. They're optional, though.",
  },
];

export function TrainerDialog({
  className,
  trainerName,
  onClose,
}: {
  className?: string;
  /** Display name of the trainer (e.g. "Sgt. Corwin"). */
  trainerName: string;
  onClose: () => void;
}) {
  return (
    <div
      className={`flex max-h-[88dvh] flex-col overflow-hidden rounded-md border border-ash/60 bg-pathstone/95 backdrop-blur ${className ?? ""}`}
    >
      {/* Header: trainer name + close. */}
      <div className="flex items-center justify-between gap-2 border-b border-ash/30 px-3 py-2.5">
        <p className="flex min-w-0 items-center gap-1.5 truncate font-mono text-sm font-semibold text-slate-100">
          <Swords className="h-4 w-4 shrink-0 text-ember" />
          {trainerName} — Combat Training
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
        <div className="flex flex-col gap-2.5">
          <p className="font-mono text-xs leading-relaxed text-slate-300">
            &ldquo;Listen up, recruit. Four things, then you&rsquo;re on your
            own — the wilds don&rsquo;t hand out second chances.&rdquo;
          </p>
          {TIPS.map((tip) => (
            <div
              key={tip.title}
              className="rounded-md border border-ash/25 bg-obsidian/40 px-2.5 py-2"
            >
              <p className="font-mono text-[11px] font-semibold uppercase tracking-widest text-amber-200">
                {tip.title}
              </p>
              <p className="mt-0.5 font-mono text-xs leading-relaxed text-slate-300">
                {tip.body}
              </p>
            </div>
          ))}
          <p className="font-mono text-xs leading-relaxed text-slate-300">
            &ldquo;Skip the dummies if you like — step on the glowing portal
            disc through the north gate and it&rsquo;ll drop you at the first
            town. Elder Rowan there has work for anyone who can hold a
            blade.&rdquo;
          </p>
          <button
            onClick={onClose}
            className="mt-1 rounded-md bg-ember/80 px-3 py-2 font-mono text-xs font-semibold uppercase tracking-widest text-pathstone transition hover:bg-ember active:scale-95"
          >
            Got It — To the Yard
          </button>
        </div>
      </div>
    </div>
  );
}
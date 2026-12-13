"use client";

/**
 * Settings screen (overhaul M2, §2g) — minimal for now, structured to grow:
 * the SFX toggle is the first preference, persisted via the settings store
 * and live-applied to a running scene through `obsidian-settings-changed`.
 */

import { useState } from "react";
import { getSettings, updateSettings } from "@/engine/gameState/settings";

export function SettingsScreen({
  onClose,
  className,
}: {
  onClose: () => void;
  className?: string;
}) {
  const [sfx, setSfx] = useState(() => getSettings().sfx);
  const [showDpad, setShowDpad] = useState(() => getSettings().showDpad);

  function toggleSfx(): void {
    const next = !sfx;
    setSfx(next);
    updateSettings({ sfx: next });
    // Live-apply if a game scene is running (no-op on the title screen).
    window.dispatchEvent(new CustomEvent("obsidian-settings-changed"));
  }

  function toggleDpad(): void {
    const next = !showDpad;
    setShowDpad(next);
    updateSettings({ showDpad: next });
    // Live-apply: TouchInput listens for this event and hides/shows the pad.
    window.dispatchEvent(new CustomEvent("obsidian-settings-changed"));
  }

  return (
    <div
      className={`flex flex-col overflow-hidden rounded-md border border-ash bg-pathstone/95 shadow-2xl backdrop-blur ${className ?? ""}`}
    >
      <header className="flex items-center justify-between border-b border-ash px-3 py-2">
        <h2 className="font-mono text-sm font-bold uppercase tracking-widest text-slate-100">
          Settings
        </h2>
        <button
          onClick={onClose}
          aria-label="Close settings"
          className="rounded px-2 py-1 font-mono text-xs uppercase tracking-widest text-frost transition hover:bg-ash hover:text-slate-100"
        >
          Close
        </button>
      </header>

      <div className="flex flex-col gap-3 px-3 py-3">
        <label className="flex items-center justify-between gap-3">
          <span className="font-mono text-xs uppercase tracking-widest text-slate-200">
            Sound effects
          </span>
          <button
            role="switch"
            aria-checked={sfx}
            aria-label="Toggle sound effects"
            onClick={toggleSfx}
            className={`relative h-6 w-11 rounded-full border transition ${
              sfx ? "border-ember/60 bg-ember/30" : "border-ash bg-obsidian"
            }`}
          >
            <span
              className={`absolute top-0.5 h-4 w-4 rounded-full transition-all ${
                sfx ? "left-6 bg-ember" : "left-1 bg-slate-500"
              }`}
            />
          </button>
        </label>

        <label className="flex items-center justify-between gap-3">
          <span className="font-mono text-xs uppercase tracking-widest text-slate-200">
            Show D-pad
            <span className="block font-sans text-[10px] normal-case tracking-normal text-slate-500">
              On-screen movement buttons (off = tap-to-move + swipe)
            </span>
          </span>
          <button
            role="switch"
            aria-checked={showDpad}
            aria-label="Toggle on-screen D-pad"
            onClick={toggleDpad}
            className={`relative h-6 w-11 shrink-0 rounded-full border transition ${
              showDpad ? "border-ember/60 bg-ember/30" : "border-ash bg-obsidian"
            }`}
          >
            <span
              className={`absolute top-0.5 h-4 w-4 rounded-full transition-all ${
                showDpad ? "left-6 bg-ember" : "left-1 bg-slate-500"
              }`}
            />
          </button>
        </label>

        <p className="font-mono text-[10px] leading-relaxed text-slate-500">
          More options (screen shake, accessibility) arrive with later
          milestones. Saves live on this device and can be exported when that
          system lands.
        </p>
      </div>
    </div>
  );
}
"use client";

/**
 * Title Screen (overhaul M2, §2g) — the launch landing: branding plus
 * New Game / Load Game / Settings. New Game hands off to Character Creation
 * (via the game screen's creation gate), structured so an intro sequence can
 * be slotted in between later without touching this screen.
 */

import { useState } from "react";
import { CharacterStore } from "@/engine/gameState/character";
import { InventoryStore } from "@/engine/gameState/inventory";
import { getTownState } from "@/engine/gameState/townState";
import { getQuestSystem } from "@/engine/gameState/quests";

export function TitleScreen({
  onNewGame,
  onLoadGame,
  onSettings,
}: {
  onNewGame: () => void;
  onLoadGame: () => void;
  onSettings: () => void;
}) {
  // A sealed character means "New Game" would wipe them — confirm first.
  const [confirmWipe, setConfirmWipe] = useState(false);

  function handleNewGame(): void {
    const char = CharacterStore.getInstance();
    if (char.needsCreation) {
      // Fresh slate — the game screen's creation gate takes over.
      onNewGame();
      return;
    }
    setConfirmWipe(true);
  }

  function confirmNewGame(): void {
    CharacterStore.getInstance().resetForNewGame();
    InventoryStore.getInstance().resetForNewGame();
    // Overhaul M3: a fresh world re-rolls the starting town on next boot.
    getTownState().resetTown();
    // Overhaul M3b: a fresh run starts with no active quest (the elder's
    // starter quest is re-offered on the first visit).
    getQuestSystem().reset();
    setConfirmWipe(false);
    onNewGame();
  }

  return (
    <div className="relative flex h-dvh w-full flex-col items-center justify-center overflow-hidden bg-obsidian px-6">
      {/* Faint ember horizon glow — the only warmth on the title, echoing the
          in-game accent palette without touching the naturalistic world. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-ember/10 via-transparent to-transparent"
      />

      <div className="relative text-center">
        <p className="font-mono text-[10px] uppercase tracking-[0.5em] text-frost sm:text-xs">
          A Turn-Based Descent
        </p>
        <h1 className="mt-3 font-mono text-4xl font-bold leading-tight tracking-[0.15em] text-slate-100 sm:text-6xl">
          THE OBSIDIAN
          <br />
          PATH
        </h1>
        <p className="mt-4 max-w-sm font-mono text-xs leading-relaxed text-slate-400 sm:text-sm">
          Black glass frames the world — but the lands beyond it are alive.
        </p>
      </div>

      <nav className="relative mt-12 flex w-full max-w-xs flex-col gap-3">
        <MenuButton label="New Game" accent onClick={handleNewGame} />
        <MenuButton label="Load Game" onClick={onLoadGame} />
        <MenuButton label="Settings" onClick={onSettings} />
      </nav>

      <p className="relative mt-10 font-mono text-[10px] tracking-widest text-slate-600">
        MILESTONE 2 · TITLE &amp; SAVES
      </p>

      {/* Destructive-new-game confirmation (only when a character exists). */}
      {confirmWipe && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-obsidian/85 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-md border border-ember/50 bg-pathstone/95 p-4 shadow-2xl">
            <h2 className="font-mono text-sm font-bold uppercase tracking-widest text-ember">
              Begin a new game?
            </h2>
            <p className="mt-2 font-mono text-xs leading-relaxed text-slate-300">
              A sealed character already exists. Starting a new game will{" "}
              <span className="text-ember">discard them</span> and return you to
              character creation. This cannot be undone.
            </p>
            <div className="mt-4 flex gap-2">
              <button
                onClick={confirmNewGame}
                className="flex-1 rounded border border-ember/60 bg-ember/15 px-3 py-2 font-mono text-xs uppercase tracking-widest text-ember transition hover:bg-ember/25 active:scale-95"
              >
                Create New
              </button>
              <button
                onClick={() => setConfirmWipe(false)}
                className="flex-1 rounded border border-ash bg-ash/40 px-3 py-2 font-mono text-xs uppercase tracking-widest text-slate-300 transition hover:bg-ash/70 active:scale-95"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function MenuButton({
  label,
  onClick,
  accent = false,
}: {
  label: string;
  onClick: () => void;
  accent?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={
        accent
          ? "rounded-md border border-ember/60 bg-ember/15 px-6 py-3 font-mono text-sm uppercase tracking-widest text-ember transition hover:bg-ember/25 active:scale-95"
          : "rounded-md border border-ash bg-pathstone/80 px-6 py-3 font-mono text-sm uppercase tracking-widest text-slate-200 transition hover:border-frost/60 hover:bg-ash active:scale-95"
      }
    >
      {label}
    </button>
  );
}
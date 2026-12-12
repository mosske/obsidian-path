"use client";

/**
 * Save / Load screen (overhaul M2, §2g) — one component, two modes:
 *
 *  - SAVE mode (in-game, opened from the Paper Doll menu): a "New Save" name
 *    field on top, then every existing save newest-first. Clicking an existing
 *    save OVERWRITES it (thumbnail + timestamp refresh); each entry carries a
 *    Delete button.
 *  - LOAD mode (Title Screen, or the Paper Doll menu in-game): clicking a save
 *    loads it. From the title it arms the pending-load intent and launches the
 *    game; in-game it dispatches `obsidian-load-request` straight to the scene.
 *
 * The engine owns the actual capture/restore (the scene serializes the run and
 * reports back via `obsidian-save-done` / `obsidian-load-done`); this screen
 * is pure presentation + dispatch, matching the decoupled-event pattern used
 * by Rest and Inventory.
 */

import { useCallback, useEffect, useState } from "react";
import { SaveManager, type SaveSlotRecord } from "@/engine/systems/saveManager";

export function SaveLoadScreen({
  mode,
  inGame,
  onClose,
  onLaunch,
  className,
}: {
  mode: "save" | "load";
  /** True when the Phaser scene is alive (in-game menu) vs the title screen. */
  inGame: boolean;
  onClose: () => void;
  /** Title-screen load path: the save was picked, launch the game with it. */
  onLaunch?: (saveId: string) => void;
  className?: string;
}) {
  const [saves, setSaves] = useState<SaveSlotRecord[]>(() => SaveManager.listSaves());
  const [newName, setNewName] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(() => setSaves(SaveManager.listSaves()), []);

  // Outcome events from the scene (in-game save/load round-trips).
  useEffect(() => {
    if (!inGame) return;
    const onDone = (e: Event): void => {
      const d = (e as CustomEvent).detail as { ok?: boolean; name?: string } | undefined;
      setBusy(false);
      setStatus(d?.ok ? "Done." : "Something went wrong — try again.");
      refresh();
    };
    window.addEventListener("obsidian-save-done", onDone);
    window.addEventListener("obsidian-load-done", onDone);
    return () => {
      window.removeEventListener("obsidian-save-done", onDone);
      window.removeEventListener("obsidian-load-done", onDone);
    };
  }, [inGame, refresh]);

  function dispatchSave(detail: { name?: string; overwriteId?: string }): void {
    setBusy(true);
    setStatus(null);
    window.dispatchEvent(new CustomEvent("obsidian-save-request", { detail }));
  }

  function handleNewSave(): void {
    const name = newName.trim();
    if (!name) return;
    dispatchSave({ name });
    setNewName("");
  }

  function handleOverwrite(rec: SaveSlotRecord): void {
    if (busy) return;
    dispatchSave({ overwriteId: rec.id });
  }

  function handleDelete(rec: SaveSlotRecord): void {
    SaveManager.deleteSave(rec.id);
    refresh();
    setStatus(`Deleted "${rec.name}".`);
  }

  function handleLoad(rec: SaveSlotRecord): void {
    if (busy) return;
    if (inGame) {
      setBusy(true);
      setStatus(null);
      window.dispatchEvent(new CustomEvent("obsidian-load-request", { detail: { id: rec.id } }));
      return;
    }
    // Title screen: arm the intent, then the page launches the game.
    onLaunch?.(rec.id);
  }

  return (
    <div
      className={`flex flex-col overflow-hidden rounded-md border border-ash bg-pathstone/95 shadow-2xl backdrop-blur ${className ?? ""}`}
    >
      <header className="flex items-center justify-between border-b border-ash px-3 py-2">
        <h2 className="font-mono text-sm font-bold uppercase tracking-widest text-slate-100">
          {mode === "save" ? "Save Game" : "Load Game"}
        </h2>
        <button
          onClick={onClose}
          aria-label="Close save/load screen"
          className="rounded px-2 py-1 font-mono text-xs uppercase tracking-widest text-frost transition hover:bg-ash hover:text-slate-100"
        >
          Close
        </button>
      </header>

      {/* New Save (save mode, in-game only — the title has no run to capture). */}
      {mode === "save" && inGame && (
        <div className="flex gap-2 border-b border-ash px-3 py-2">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleNewSave();
            }}
            placeholder="New save name…"
            maxLength={32}
            className="min-w-0 flex-1 rounded border border-ash bg-obsidian px-2 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-frost focus:outline-none"
          />
          <button
            onClick={handleNewSave}
            disabled={!newName.trim() || busy}
            className="rounded border border-ember/60 bg-ember/15 px-3 py-1.5 font-mono text-xs uppercase tracking-widest text-ember transition hover:bg-ember/25 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Save
          </button>
        </div>
      )}

      <div className="ui-scroll min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {saves.length === 0 ? (
          <p className="px-2 py-6 text-center font-mono text-xs text-slate-500">
            {mode === "save"
              ? "No saves yet — name your run above."
              : "No saves yet. Begin a new game and save it from the Paper Doll menu."}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {saves.map((rec) => (
              <li key={rec.id}>
                <div className="group flex items-stretch gap-2 rounded border border-ash bg-obsidian/60 p-2 transition hover:border-frost/50">
                  {/* Thumbnail (or placeholder). */}
                  <div className="h-14 w-24 shrink-0 overflow-hidden rounded border border-ash/60 bg-ash/30">
                    {rec.thumbnail ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={rec.thumbnail}
                        alt=""
                        className="h-full w-full object-cover [image-rendering:pixelated]"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center font-mono text-[9px] text-slate-600">
                        no image
                      </div>
                    )}
                  </div>

                  {/* Name + timestamp; click loads (load mode) or overwrites (save mode). */}
                  <button
                    onClick={() => (mode === "load" ? handleLoad(rec) : handleOverwrite(rec))}
                    disabled={busy || (mode === "save" && !inGame)}
                    className="min-w-0 flex-1 rounded text-left disabled:cursor-not-allowed"
                    title={mode === "load" ? "Load this save" : "Overwrite this save"}
                  >
                    <span className="block truncate font-mono text-xs font-bold text-slate-100">
                      {rec.name}
                    </span>
                    <span className="mt-0.5 block font-mono text-[10px] text-frost">
                      {formatDate(rec.updatedAt)}
                    </span>
                    <span className="mt-0.5 block font-mono text-[10px] text-slate-500">
                      {mode === "save" ? "Click to overwrite" : "Click to load"}
                    </span>
                  </button>

                  <button
                    onClick={() => handleDelete(rec)}
                    aria-label={`Delete save ${rec.name}`}
                    className="self-center rounded border border-ash px-2 py-1 font-mono text-[10px] uppercase tracking-widest text-slate-400 transition hover:border-ember/60 hover:text-ember active:scale-95"
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {status && (
        <p className="border-t border-ash px-3 py-1.5 font-mono text-[10px] text-frost">{status}</p>
      )}
    </div>
  );
}

/** Compact local date/time for save entries (e.g. "11 Dec 2026, 15:35"). */
function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const date = d.toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" });
  const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return `${date}, ${time}`;
}
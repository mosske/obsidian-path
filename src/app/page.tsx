"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";

/**
 * Server-safe entry for `/`.
 *
 * The entire Phaser engine graph (and phaser itself) touches browser globals
 * at module scope — Phaser's DeviceOS probe reads `navigator`/`window` the
 * moment the bundle is evaluated. Next.js prerenders even "use client" pages
 * to produce the HTML shell, so a static engine import here crashes the build
 * with `ReferenceError: window is not defined` during `next build`.
 *
 * `next/dynamic` with `ssr: false` keeps the game UI out of the server
 * bundle entirely: `/` prerenders to a lightweight loading shell, and the
 * engine chunk is fetched and evaluated only in the browser, after mount.
 */
const GameUI = dynamic(() => import("@/components/ui/GameUI"), {
  ssr: false,
  loading: () => (
    <div className="flex h-dvh w-full items-center justify-center bg-obsidian">
      <p className="animate-pulse font-mono text-sm tracking-widest text-pathstone">
        ENTERING THE PATH…
      </p>
    </div>
  ),
});

/**
 * Placeholder main menu shown after "Exit to Main Menu". Milestone 2 replaces
 * this with the full Title Screen (New Game / Load Game / Settings); for M1
 * it is a clean landing point that tears the Phaser game down and can hand
 * the run straight back.
 */
function MainMenuPlaceholder({ onPlay }: { onPlay: () => void }) {
  return (
    <div className="flex h-dvh w-full flex-col items-center justify-center gap-8 bg-obsidian px-6">
      <div className="text-center">
        <h1 className="font-mono text-3xl font-bold tracking-[0.2em] text-slate-100 sm:text-5xl">
          THE OBSIDIAN PATH
        </h1>
        <p className="mt-3 font-mono text-xs uppercase tracking-widest text-frost sm:text-sm">
          Main Menu
        </p>
      </div>
      <button
        onClick={onPlay}
        className="rounded-md border border-ember/60 bg-ember/15 px-8 py-3 font-mono text-sm uppercase tracking-widest text-ember transition hover:bg-ember/25 active:scale-95"
      >
        Return to the Path
      </button>
      <p className="max-w-xs text-center font-mono text-[10px] leading-relaxed text-slate-500 sm:text-xs">
        The full title screen — New Game, Load Game, and Settings — arrives with
        Milestone 2. Your run is kept as-is.
      </p>
    </div>
  );
}

export default function Page() {
  const [inGame, setInGame] = useState(true);

  // Exit to Main Menu: the engine scene dispatches `obsidian-exit` (the
  // death-screen button or the paper-doll menu). The engine module is
  // loaded dynamically HERE so phaser never enters the server/prerender
  // graph — a static import would crash `next build` again.
  useEffect(() => {
    let cancelled = false;
    const onExit = (): void => {
      // Tear the Phaser game down before unmounting the UI, so the canvas is
      // gone and the next mount starts from a clean slate.
      void import("@/engine").then((mod) => {
        if (cancelled) return;
        mod.destroyGame();
        setInGame(false);
      });
    };
    window.addEventListener("obsidian-exit", onExit);
    return () => {
      cancelled = true;
      window.removeEventListener("obsidian-exit", onExit);
    };
  }, []);

  if (!inGame) return <MainMenuPlaceholder onPlay={() => setInGame(true)} />;
  return <GameUI />;
}
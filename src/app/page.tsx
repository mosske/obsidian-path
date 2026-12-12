"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { TitleScreen } from "@/components/ui/TitleScreen";
import { SaveLoadScreen } from "@/components/ui/SaveLoadScreen";
import { SettingsScreen } from "@/components/ui/SettingsScreen";
import { setPendingLoad } from "@/engine/gameState/loadIntent";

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
 *
 * Screen flow (overhaul M2): the app launches into the Title Screen
 * (New Game / Load Game / Settings). New Game hands off to the game screen,
 * whose creation gate runs character creation; Load Game arms the pending-load
 * intent and then mounts the game, which restores the save at the end of its
 * create(). "Exit to Main Menu" (death screen or paper-doll menu) tears the
 * Phaser game down and returns here.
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

type Screen = "title" | "title-load" | "title-settings" | "game";

export default function Page() {
  const [screen, setScreen] = useState<Screen>("title");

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
        setScreen("title");
      });
    };
    window.addEventListener("obsidian-exit", onExit);
    return () => {
      cancelled = true;
      window.removeEventListener("obsidian-exit", onExit);
    };
  }, []);

  /** Title-screen load: arm the pending-load intent, then mount the game. */
  const launchWithSave = useCallback((saveId: string) => {
    setPendingLoad(saveId);
    setScreen("game");
  }, []);

  if (screen === "game") return <GameUI />;

  if (screen === "title-load") {
    return (
      <div className="flex h-dvh w-full items-center justify-center bg-obsidian p-3 sm:p-6">
        <SaveLoadScreen
          mode="load"
          inGame={false}
          className="max-h-[92dvh] w-[min(94vw,30rem)]"
          onClose={() => setScreen("title")}
          onLaunch={launchWithSave}
        />
      </div>
    );
  }

  if (screen === "title-settings") {
    return (
      <div className="flex h-dvh w-full items-center justify-center bg-obsidian p-3 sm:p-6">
        <SettingsScreen
          className="max-h-[92dvh] w-[min(94vw,26rem)]"
          onClose={() => setScreen("title")}
        />
      </div>
    );
  }

  return (
    <TitleScreen
      onNewGame={() => setScreen("game")}
      onLoadGame={() => setScreen("title-load")}
      onSettings={() => setScreen("title-settings")}
    />
  );
}
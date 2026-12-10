"use client";

import dynamic from "next/dynamic";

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

export default function Page() {
  return <GameUI />;
}
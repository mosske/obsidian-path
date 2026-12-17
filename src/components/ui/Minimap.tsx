"use client";

import { useEffect, useRef } from "react";
// Pure module (no Phaser/React): the engine pushes precomputed frame data
// into this singleton ~4Hz; the HUD polls it and paints plain colors only.
import { getMinimapStore, type MinimapFrame } from "@/engine/gameState/minimap";

/** Minimap cell edge in CSS pixels (25×25 grid → 100×100 map). */
const CELL = 4;
/** Poll cadence — the engine only swaps frames at ~4Hz anyway. */
const POLL_MS = 500;

/** Quest markers read gold, the town anchor soft cyan, the portal violet. */
const QUEST_COLOR = "#fbbf24";
const TOWN_COLOR = "#67e8f9";
const PORTAL_COLOR = "#c4b5fd";

/** Marker color per kind (single source for paint + labels). */
function markerColor(kind: "quest" | "town" | "portal"): string {
  if (kind === "quest") return QUEST_COLOR;
  if (kind === "portal") return PORTAL_COLOR;
  return TOWN_COLOR;
}

/** Compass word for a tile delta (screen-reader label support). */
function dirWord(dx: number, dz: number): string {
  const ns = dz < 0 ? "north" : dz > 0 ? "south" : "";
  const ew = dx > 0 ? "east" : dx < 0 ? "west" : "";
  if (ns && ew) return `${ns}${ew}`;
  return ns || ew || "here";
}

/** Human description of the current frame, for the canvas aria-label. */
function frameLabel(f: MinimapFrame): string {
  if (f.markers.length === 0) return "Minimap. No waypoints tracked.";
  const parts = f.markers.slice(0, 4).map((m) => {
    const dist = Math.max(Math.abs(m.dx), Math.abs(m.dz));
    const where = dist === 0 ? "right here" : `${dist} tiles ${dirWord(m.dx, m.dz)}`;
    const what =
      m.kind === "quest"
        ? `Quest target ${m.label}`
        : m.kind === "portal"
          ? "Portal"
          : "Town";
    return `${what} is ${where}`;
  });
  return `Minimap. ${parts.join(". ")}.`;
}

/** Small filled triangle pointing along `angle`, tip at (x, y). */
function drawArrow(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, color: string): void {
  const s = 4.5;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(s, 0);
  ctx.lineTo(-s * 0.7, s * 0.7);
  ctx.lineTo(-s * 0.7, -s * 0.7);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** Paint one frame: cell colors, the player dot, and the wayfinding marker. */
function drawFrame(canvas: HTMLCanvasElement, f: MinimapFrame): void {
  // Crisp on high-DPR phones: back the canvas at device resolution, paint in
  // CSS pixels via a transform, and keep edges hard (no smoothing).
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const px = f.size * CELL;
  if (canvas.width !== Math.round(px * dpr)) {
    canvas.width = Math.round(px * dpr);
    canvas.height = Math.round(px * dpr);
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = false;

  // 1. Terrain cells (row-major, iz-major — same layout the engine wrote).
  for (let i = 0; i < f.colors.length; i++) {
    const cx = (i % f.size) * CELL;
    const cy = Math.floor(i / f.size) * CELL;
    ctx.fillStyle = f.colors[i];
    ctx.fillRect(cx, cy, CELL, CELL);
  }

  // 2. Player: a bright pixel-diamond dead-center, dark-rimmed so it reads on
  //    any terrain (the frame is always centered on the hero).
  const c = f.radius * CELL + CELL / 2;
  ctx.fillStyle = "#0f172a";
  ctx.fillRect(c - 3.5, c - 3.5, 7, 7);
  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(c - 2.5, c - 2.5, 5, 5);

  // 3. Wayfinding markers: a ringed dot when on the patch, otherwise a
  //    triangle clamped to the rim pointing the way (edge guide arrows).
  //    Town (cyan), portal (violet), quest targets (gold) — up to a handful.
  for (const m of f.markers) {
    const mx = (f.radius + m.dx) * CELL + CELL / 2;
    const my = (f.radius + m.dz) * CELL + CELL / 2;
    const color = markerColor(m.kind);
    if (mx >= -CELL && mx <= px + CELL && my >= -CELL && my <= px + CELL) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(mx, my, 4.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(mx, my, 2.5, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const ex = Math.max(5, Math.min(px - 5, mx));
      const ey = Math.max(5, Math.min(px - 5, my));
      drawArrow(ctx, ex, ey, Math.atan2(my - c, mx - c), color);
    }
  }
}

/**
 * Corner minimap (Milestone 6, §2h — "Minimap + quest wayfinding").
 *
 * A 25×25 downsampled tile patch centered on the hero, painted from the
 * engine's solidity query colors: rivers grade by depth (darker = deeper =
 * impassable), fords brighten (wadeable), mountain passes read as a warm
 * trail, and blocked tiles darken. Wayfinding markers ride along — the town
 * anchor (cyan), the tutorial portal while near it (violet), and the nearest
 * living quest targets (gold); off-patch markers clamp to the rim as guide
 * arrows so the way is never lost.
 *
 * Pure display: taps pass straight through (pointer-events-none), and the
 * only state is the imperative canvas paint — no React churn per frame.
 */
export default function Minimap() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lastStamp = useRef(-1);

  useEffect(() => {
    const id = window.setInterval(() => {
      const frame = getMinimapStore().get();
      if (!frame || frame.stamp === lastStamp.current) return;
      lastStamp.current = frame.stamp;
      const canvas = canvasRef.current;
      if (!canvas) return;
      drawFrame(canvas, frame);
      // Screen readers get the live wayfinding readout, not just "minimap".
      canvas.setAttribute("aria-label", frameLabel(frame));
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div
      className="pointer-events-none absolute right-2 top-24 z-20 sm:right-4"
      aria-hidden="false"
    >
      <div className="relative rounded-md border border-ash/60 bg-pathstone/85 p-1 backdrop-blur">
        <canvas
          ref={canvasRef}
          role="img"
          aria-label="Minimap. Waiting for the world…"
          className="block rounded-sm"
          style={{ width: 25 * CELL, height: 25 * CELL }}
        />
        {/* North tick — the map is world-aligned, so north is always up. */}
        <span className="absolute left-1/2 top-1 -translate-x-1/2 font-mono text-[7px] leading-none text-slate-300/70 [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]">
          N
        </span>
      </div>
    </div>
  );
}
/**
 * Diagnostic v4: how expensive is a rect-clean ring survey inside the
 * playability gate, and what does the rect-clean candidate distribution look
 * like across random seeds? (Decides the gate bar for B2 town placement.)
 */
import { newWorldSeed } from "./src/engine/world/worldSeed";
import { setWorldSeed, getWorldSeed } from "./src/engine/world/worldSeed";
import { describeTile, isVeilTile } from "./src/engine/world/solidity";
import {
  gladeReachableSet,
  unpackTileKey,
  TOWN_RING_MIN,
  TOWN_RING_MAX,
  COMFORTABLE,
} from "./src/engine/world/seedCheck";

const R = 7;
const memo = new Map<number, ReturnType<typeof describeTile>>();
function desc(tx: number, tz: number) {
  const k = (tx + 4096) * 8192 + (tz + 4096);
  let d = memo.get(k);
  if (d === undefined) {
    d = describeTile(tx, tz);
    memo.set(k, d);
  }
  return d;
}
function rectClean(cx: number, cz: number): boolean {
  for (let dz = -R; dz <= R; dz++) {
    for (let dx = -R; dx <= R; dx++) {
      const d = desc(cx + dx, cz + dz);
      if (d.water !== "none" || d.biome === "mountain") return false;
    }
  }
  return true;
}

const N = 150;
const counts: number[] = [];
const t0 = Date.now();
for (let i = 0; i < N; i++) {
  setWorldSeed(newWorldSeed());
  const seen = gladeReachableSet();
  let rectCleanCount = 0;
  for (const k of seen) {
    const { tx, tz } = unpackTileKey(k);
    const dist = Math.max(Math.abs(tx), Math.abs(tz));
    if (dist < TOWN_RING_MIN || dist > TOWN_RING_MAX) continue;
    if (!COMFORTABLE.has(desc(tx, tz).biome)) continue;
    if (rectClean(tx, tz)) rectCleanCount++;
  }
  counts.push(rectCleanCount);
}
const ms = Date.now() - t0;
counts.sort((a, b) => a - b);
console.log(
  JSON.stringify({
    worlds: N,
    totalMs: ms,
    perWorldMs: Math.round((ms / N) * 10) / 10,
    min: counts[0],
    p10: counts[Math.floor(N * 0.1)],
    med: counts[Math.floor(N * 0.5)],
    max: counts[N - 1],
    below1: counts.filter((c) => c < 1).length,
    below8: counts.filter((c) => c < 8).length,
    below30: counts.filter((c) => c < 30).length,
  }),
);
/**
 * The tile-grid constant (overhaul M3, §2g).
 *
 * TILE is the canonical world-grid size every system agrees on: the player,
 * enemies, and the turn loop move exactly one TILE per step, the terrain
 * renderer paints one tile per TILE, and site rectangles are measured in
 * tiles. It lives here — a dependency-free module — so pure data code
 * (sites.ts, townState.ts) can use the grid without importing the engine
 * (and phaser) into React/SSR graphs. terrain.ts re-exports it for the many
 * engine files that already import TILE from there.
 */
export const TILE = 64;
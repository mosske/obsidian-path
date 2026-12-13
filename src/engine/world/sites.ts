/**
 * Sites — structured, deterministic locations stamped onto the procedural
 * world (overhaul M3, §2g).
 *
 * The overworld is an infinite noise-driven map; a *site* is a bounded tile
 * rectangle whose ground biome is forced (so a town reads as a town, not as
 * whatever noise happened to fall there) and which hosts a fixed set of placed
 * objects (portal, vendor, quest-giver, houses, well, signs, practice dummies).
 *
 * Sites are the bridge between "procedural wilderness" and the structured RPG
 * loop: the tutorial meadow where the hero learns to move/attack, and the
 * random safe starting town reached through the portal. Everything here is pure
 * data + pure functions — the scene's SiteManager turns a Site into Phaser
 * objects, and the terrain renderer queries `biomeAtTile` to override noise.
 *
 * Tile <-> world mapping (matches the player's grid snapping and the terrain
 * renderer): tile (tx, tz) occupies world pixels [tx*TILE, (tx+1)*TILE); an
 * object or the player's standing position at tile (tx, tz) is the corner
 * (tx*TILE, tz*TILE).
 */

import { TILE } from "./grid";
import { biomeAt } from "../systems/biomes";

/** Inclusive tile-rectangle bounds. */
export interface SiteRect {
  tx0: number;
  tz0: number;
  tx1: number;
  tz1: number;
}

/** The kinds of thing a site can place. */
export type SiteObjectKind =
  | "portal" // glowing travel gate (tutorial -> town)
  | "sign" // readable hint banner (tutorial text)
  | "dummy" // practice target (passive, attackable)
  | "house" // town building (pixel-art prop)
  | "well" // town landmark
  | "fence" // town perimeter segment
  | "vendor" // NPC: buy/sell gear + potions
  | "questGiver"; // NPC: offers the starter quest

export interface SiteObject {
  kind: SiteObjectKind;
  /** Tile coordinates of the object's anchor (world = tx*TILE, tz*TILE). */
  tx: number;
  tz: number;
  /** Sign text / NPC name / label rendered above or on the object. */
  text?: string;
  /** Stable id for interaction targeting (e.g. "vendor", "quest:starter"). */
  id?: string;
}

export type SiteKind = "tutorial" | "town";

export interface Site {
  id: string;
  kind: SiteKind;
  /** Display name (town name, "Tutorial Glade", ...). */
  name: string;
  /** Ground rectangle in tile indices (inclusive). */
  rect: SiteRect;
  /** Forced ground biome key for every tile inside `rect`. */
  biome: string;
  /** Safe zones field no natural encounters (town + tutorial). */
  safe: boolean;
  objects: SiteObject[];
}

/** Convert tile coords to the world-pixel corner the player/enemies stand on. */
export function tileToWorld(tx: number, tz: number): { x: number; y: number } {
  return { x: tx * TILE, y: tz * TILE };
}

/** Convert a world pixel to its tile index (floor, matching the grid). */
export function worldToTile(x: number, y: number): { tx: number; tz: number } {
  return { tx: Math.floor(x / TILE), tz: Math.floor(y / TILE) };
}

/** True when world point (x, y) lies inside a tile rectangle. */
export function inRect(rect: SiteRect, x: number, y: number): boolean {
  const { tx, tz } = worldToTile(x, y);
  return tx >= rect.tx0 && tx <= rect.tx1 && tz >= rect.tz0 && tz <= rect.tz1;
}

/**
 * Biomes that read as "buildable land" for a town site. Water, mountains,
 * snowfields, marsh and the Veil pockets are all rejected when choosing a town
 * location, so the starting town is always a comfortable, walkable spot.
 */
const TOWN_LAND_BIOMES = new Set(["plains", "forest", "beach", "desert"]);

/**
 * Choose a random, safe starting-town tile: a random bearing + distance from
 * the origin, scanned outward until the noise resolves to buildable land.
 * Determinism isn't required here (the chosen tile is persisted into saves),
 * but the scan guarantees the result is always on solid, natural ground.
 */
export function pickTownTile(): { tx: number; tz: number } {
  // Random bearing, distance ~ 24..64 tiles out — far enough to feel like a
  // journey from the tutorial, close enough to stay in the same world region.
  const bearing = Math.random() * Math.PI * 2;
  const distance = 24 + Math.random() * 40;
  let tx = Math.round(Math.cos(bearing) * distance);
  let tz = Math.round(Math.sin(bearing) * distance);
  // Spiral outward until we find buildable land (bounded search).
  for (let radius = 0; radius < 24; radius++) {
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== radius) continue; // ring only
        const cx = tx + dx;
        const cz = tz + dz;
        const world = tileToWorld(cx, cz);
        if (TOWN_LAND_BIOMES.has(biomeAt(world.x, world.y))) {
          return { tx: cx, tz: cz };
        }
      }
    }
  }
  // Fallback (effectively unreachable): plains at the origin's doorstep.
  return { tx: 6, tz: 6 };
}

/** Curated town names — the starting town picks one at random. */
export const TOWN_NAMES = [
  "Ashford",
  "Millbrook",
  "Ironhold",
  "Riverbend",
  "Oakenshield",
  "Thornwick",
  "Amberfall",
  "Stonegate",
];

/**
 * The tutorial meadow: a fixed 19x19 plains glade centered on the origin where
 * the hero spawns. Hint signs teach the controls, three practice dummies give
 * the attack something to hit, and a glowing portal at the north edge carries
 * the hero to the starting town.
 */
export function makeTutorialSite(): Site {
  const r = 9; // half-extent in tiles -> 19x19 glade
  return {
    id: "tutorial",
    kind: "tutorial",
    name: "Tutorial Glade",
    rect: { tx0: -r, tz0: -r, tx1: r, tz1: r },
    biome: "plains",
    safe: true,
    objects: [
      // Hint banners around the spawn, read in a natural walking order.
      { kind: "sign", tx: -2, tz: 2, text: "Move: flick the stick or WASD\n(one step per turn)" },
      { kind: "sign", tx: 2, tz: 2, text: "Attack: tap the sword or Space\n(auto-turns to the nearest foe)" },
      { kind: "sign", tx: -2, tz: -2, text: "Dodge: tap » or Shift\nto hop clear" },
      { kind: "sign", tx: 2, tz: -2, text: "Practice on the dummies,\nthen take the portal north" },
      // Practice dummies — a small row to the east of spawn.
      { kind: "dummy", tx: 4, tz: 0 },
      { kind: "dummy", tx: 5, tz: 0 },
      { kind: "dummy", tx: 6, tz: 0 },
      // The portal: a glowing gate at the north edge of the glade.
      { kind: "portal", tx: 0, tz: -7, id: "toTown", text: "Portal" },
    ],
  };
}

/**
 * The starting town: a small walled hamlet placed at `tile` (a random safe
 * location). Houses ring a central well, a fence closes the perimeter with a
 * gap at the south (the road in), and two NPCs stand by — the vendor (gear +
 * potions) and the quest-giver (the starter quest).
 */
export function makeTownSite(tile: { tx: number; tz: number }, name?: string): Site {
  const { tx: cx, tz: cz } = tile;
  const r = 7; // half-extent -> 15x15 hamlet
  const townName = name ?? TOWN_NAMES[Math.floor(Math.random() * TOWN_NAMES.length)];
  const objects: SiteObject[] = [
    // Perimeter fence with a south gate gap (the two road tiles stay open).
    ...fenceRing(cx, cz, r),
    // Central landmark.
    { kind: "well", tx: cx, tz: cz },
    // Houses ringing the well.
    { kind: "house", tx: cx - 4, tz: cz - 4 },
    { kind: "house", tx: cx + 4, tz: cz - 4 },
    { kind: "house", tx: cx - 4, tz: cz + 3 },
    { kind: "house", tx: cx + 4, tz: cz + 3 },
    { kind: "house", tx: cx, tz: cz - 5 },
    // NPCs: the vendor west of the well, the quest-giver east.
    { kind: "vendor", tx: cx - 2, tz: cz, id: "vendor", text: "Bram the peddler" },
    { kind: "questGiver", tx: cx + 2, tz: cz, id: "quest:starter", text: "Elder Rowan" },
  ];
  return {
    id: "town",
    kind: "town",
    name: townName,
    rect: { tx0: cx - r, tz0: cz - r, tx1: cx + r, tz1: cz + r },
    biome: "town",
    safe: true,
    objects,
  };
}

/**
 * A square fence ring of tile positions, minus a 2-tile gate gap on the south
 * edge (so the town has a readable entrance aligned with the road in).
 */
function fenceRing(cx: number, cz: number, r: number): SiteObject[] {
  const out: SiteObject[] = [];
  for (let dx = -r; dx <= r; dx++) {
    const north = cz - r;
    const south = cz + r;
    // South edge keeps a 3-tile gate centered on cx.
    if (Math.abs(dx) > 1) out.push({ kind: "fence", tx: cx + dx, tz: south });
    out.push({ kind: "fence", tx: cx + dx, tz: north });
  }
  for (let dz = -r + 1; dz <= r - 1; dz++) {
    out.push({ kind: "fence", tx: cx - r, tz: cz + dz });
    out.push({ kind: "fence", tx: cx + r, tz: cz + dz });
  }
  return out;
}

/**
 * Build the world's site list for a run. The tutorial is always at the origin;
 * the town sits at `townTile` (persisted across saves so the same town is
 * restored). Names are stable once chosen (the caller passes the saved name).
 */
export function generateSites(townTile: { tx: number; tz: number }, townName?: string): Site[] {
  return [makeTutorialSite(), makeTownSite(townTile, townName)];
}

/**
 * The pure site-solidity map (Milestone 6, §2h): the tile keys of every site
 * structure that blocks movement. Fence rings, house walls, and wells are
 * solid; the portal stays walkable (stepping on it is how travel works),
 * signs and NPCs never block (soft clutter + tap targets), and practice
 * dummies are enemies, not terrain. Keys are `"tx,tz"` strings — the same
 * convention pathfind.ts uses — so the scene can wire the set straight into
 * the solidity query's `siteSolid` hook.
 */
export function buildSiteSoliditySet(sites: Site[]): Set<string> {
  const solid = new Set<string>();
  for (const site of sites) {
    for (const obj of site.objects) {
      if (obj.kind === "fence" || obj.kind === "house" || obj.kind === "well") {
        solid.add(`${obj.tx},${obj.tz}`);
      }
    }
  }
  return solid;
}
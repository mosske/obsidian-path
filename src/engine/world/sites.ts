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
import { describeTile, isVeilTile } from "./solidity";
import { gladeReachableSet, packTile, unpackTileKey } from "./seedCheck";
import type { Settlement, SettlementGate, SettlementKind } from "./settlements";
import { hashString, mulberry32 } from "./settlements";
import type { RoadRoute } from "./roads";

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
  | "questGiver" // NPC: offers the starter quest
  // --- Settlement fabric (Part B §2i B2) ------------------------------------
  | "inn" // tavern: bar + dining hall + rooms for rent (interiors land in B3)
  | "stable" // barn annex of an inn (solid; pens + horses surround it)
  | "gatepost" // decorative entrance marker for open hamlets (non-solid)
  | "orchard" // fruit tree of a settlement orchard (solid)
  | "livestock"; // chicken / pig / sheep / cow / horse — decorative, non-solid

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

/**
 * Forced ground for one tile OUTSIDE a site rect (Part B §2i B2): the farm
 * ring stamps cornfields and pastures onto the wilderness just beyond a
 * settlement's walls. Read through the same biome-override seam as site
 * ground, so the terrain, the minimap, and solidity all agree — and roads
 * (painted after) correctly paint OVER fields.
 */
export interface SiteGround {
  tx: number;
  tz: number;
  /** "corn" = cornfield rows, "pasture" = grazing grass. */
  ground: "corn" | "pasture";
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
  /**
   * Farm-ring ground stamps (Part B §2i B2): cornfield/pasture tiles just
   * outside the rect. Empty/undefined for everything except settlements with
   * farmland — the ground override seam treats these like site biome, tile
   * by tile.
   */
  grounds?: SiteGround[];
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
 * the origin, spiraled outward until the town's WHOLE 15x15 rect validates.
 * The center must be glade-BFS reachable, walkable, and comfortable (the hero
 * has to be able to walk there); the rect itself only needs to be visually
 * clean — no water or mountains under it (the same standard generated
 * settlements are held to, B2): props and Veil specks inside the rect are
 * paved into built ground by the site stamp. The BFS set is cached per seed
 * (the playability gate warmed it), so this is a bounded pure-math scan.
 * Determinism isn't required (the tile is persisted into saves), but the
 * search guarantees the town never lands in the sea, on a peak, or somewhere
 * the hero can't walk to.
 */
export function pickTownTile(): { tx: number; tz: number } {
  const reached = gladeReachableSet();
  const R = 7; // makeTownSite's half-extent — the rect that must stay clean.

  // Local describe memo: spiral candidates' rects overlap heavily, and the
  // noise sampling behind describeTile is the expensive part.
  const memo = new Map<number, ReturnType<typeof describeTile>>();
  const desc = (tx: number, tz: number) => {
    const k = packTile(tx, tz);
    let d = memo.get(k);
    if (d === undefined) {
      d = describeTile(tx, tz);
      memo.set(k, d);
    }
    return d;
  };

  /** Center standard: reachable + walkable + comfortable + visually clean. */
  const centerOk = (cx: number, cz: number): boolean => {
    if (!reached.has(packTile(cx, cz))) return false;
    const d = desc(cx, cz);
    return (
      !d.solid &&
      d.water === "none" &&
      d.biome !== "mountain" &&
      !isVeilTile(cx, cz) &&
      TOWN_LAND_BIOMES.has(d.biome)
    );
  };

  /** Rect standard (visual only): a coastal center would otherwise jut half
   *  onto the ocean (the site stamp would pave sea tiles into town ground).
   *  Props/Veil inside the rect are pave-able; per-tile reachability doesn't
   *  matter — the stamped ground is walkable and the center anchors it. */
  const rectOk = (cx: number, cz: number): boolean => {
    for (let dz = -R; dz <= R; dz++) {
      for (let dx = -R; dx <= R; dx++) {
        const d = desc(cx + dx, cz + dz);
        if (d.water !== "none" || d.biome === "mountain") return false;
      }
    }
    return true;
  };

  const tryCenter = (cx: number, cz: number): { tx: number; tz: number } | null =>
    centerOk(cx, cz) && rectOk(cx, cz) ? { tx: cx, tz: cz } : null;

  // Random bearing, distance ~ 24..64 tiles out — far enough to feel like a
  // journey from the tutorial, close enough to stay in the same world region.
  const bearing = Math.random() * Math.PI * 2;
  const distance = 24 + Math.random() * 40;
  const tx = Math.round(Math.cos(bearing) * distance);
  const tz = Math.round(Math.sin(bearing) * distance);
  // Spiral outward from that bearing point (bounded search).
  for (let radius = 0; radius < 24; radius++) {
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== radius) continue; // ring only
        const hit = tryCenter(tx + dx, tz + dz);
        if (hit) return hit;
      }
    }
  }

  // Second chance: the bearing point may have landed in open water, so
  // scan the whole reachable town ring for tiles that FULLY validate — the
  // center AND the whole 15x15 rect. Collect every valid tile, then pick one
  // at random. (An earlier draft sampled center-only tiles and re-tested the
  // rect per attempt: comfortable tiles outnumber rect-clean tiles ~800:1 in
  // a healthy world, so 64 random re-tests missed them almost every time and
  // healthy worlds fell through to the {6,6} fallback — a town inside the
  // tutorial glade. rectOk early-outs on the first dirty tile and the desc
  // memo shares neighboring rects' samples, so the full-ring scan is cheap.)
  const hits: { tx: number; tz: number }[] = [];
  for (const k of reached) {
    const { tx: x, tz: z } = unpackTileKey(k);
    const dist = Math.max(Math.abs(x), Math.abs(z));
    if (dist < 24 || dist > 64) continue;
    const hit = tryCenter(x, z);
    if (hit) hits.push(hit);
  }
  if (hits.length > 0) {
    return hits[Math.floor(Math.random() * hits.length)];
  }

  // Fallback (unreachable on any world the playability gate accepts: the
  // gate requires 30+ comfortable ring tiles whose whole 15x15 rect is
  // clean ground — exactly the tiles the scan above collects).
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
 * potions) and the quest-giver (the starter quest). When the world's farm
 * planner drew a ring for the home town (`plan`, keyed "town"), its
 * cornfields / orchards / pens stamp onto the ground just beyond the walls
 * and its structures join the object list.
 */
export function makeTownSite(
  tile: { tx: number; tz: number },
  name?: string,
  plan?: FarmPlan,
): Site {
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
  // The home town is a town too: it hosts a tavern + stable annex (the
  // southwest quadrant — clear of the houses and the south gate's walking
  // line). Name is deterministic from the town name (same run, same tavern).
  addHomeTownInn(
    cx,
    cz,
    INN_NAMES[Math.abs(hashString(townName)) % INN_NAMES.length],
    objects,
  );
  if (plan) {
    objects.push(...plan.objects);
  }
  return {
    id: "town",
    kind: "town",
    name: townName,
    rect: { tx0: cx - r, tz0: cz - r, tx1: cx + r, tz1: cz + r },
    biome: "town",
    safe: true,
    objects,
    grounds: plan && plan.grounds.length > 0 ? plan.grounds : undefined,
  };
}

/**
 * A square fence ring of tile positions, minus gate gaps (Part B §2i B2):
 * the south edge keeps its 3-tile road gate centered on cx, and every
 * FEATURE gate in `gates` (forest / water / farm entrances) cuts a
 * single-tile gap so walled cities have an entrance at every exit.
 */
function fenceRing(cx: number, cz: number, r: number, gates: SettlementGate[] = []): SiteObject[] {
  const out: SiteObject[] = [];
  const gapKeys = new Set<string>();
  for (const g of gates) {
    if (g.purpose === "road") continue; // the south gap below covers it
    gapKeys.add(`${g.tx},${g.tz}`);
  }
  for (let dx = -r; dx <= r; dx++) {
    const north = cz - r;
    const south = cz + r;
    // South edge keeps a 3-tile gate centered on cx.
    if (Math.abs(dx) > 1 && !gapKeys.has(`${cx + dx},${south}`)) {
      out.push({ kind: "fence", tx: cx + dx, tz: south });
    }
    if (!gapKeys.has(`${cx + dx},${north}`)) {
      out.push({ kind: "fence", tx: cx + dx, tz: north });
    }
  }
  for (let dz = -r + 1; dz <= r - 1; dz++) {
    if (!gapKeys.has(`${cx - r},${cz + dz}`)) {
      out.push({ kind: "fence", tx: cx - r, tz: cz + dz });
    }
    if (!gapKeys.has(`${cx + r},${cz + dz}`)) {
      out.push({ kind: "fence", tx: cx + r, tz: cz + dz });
    }
  }
  return out;
}

// --- Settlement fabric: farms, inns, gateposts (Part B §2i B2) ----------------
//
// The user design note for B2: "farms next to and around the towns and
// cities ... fields of corn or orchards or fruit trees, or animals ... pubs
// and inns ... with stables attached ... sometimes located along the roads
// between towns and cities." Everything below is pure + deterministic: the
// same settlements (same world seed) always yield the same fields, orchards,
// pens, taverns, and roadside waystations.

/** One planned farm ring: ground stamps + the structures that stand on them. */
export interface FarmPlan {
  /** Cornfield/pasture ground tiles stamped just outside the settlement. */
  grounds: SiteGround[];
  /** Orchard trees, pasture fences, and livestock for the same ring. */
  objects: SiteObject[];
}

/** Farm-ring patch types: cornfield rows, a fruit-tree orchard, a livestock
 *  pasture. Towns and cities each draw a seeded handful of these. */
type FarmPatchKind = "corn" | "orchard" | "pasture";

/** Patch footprints by kind + tier (city patches run bigger). */
const PATCH_SIZE: Record<FarmPatchKind, Record<"city" | "town", { w: number; h: number }>> = {
  corn: { city: { w: 5, h: 3 }, town: { w: 4, h: 3 } },
  orchard: { city: { w: 4, h: 2 }, town: { w: 3, h: 2 } },
  pasture: { city: { w: 5, h: 4 }, town: { w: 4, h: 3 } },
};

/** The livestock a pasture pen can hold (decorative barnyard fauna). */
const PASTURE_ANIMALS = ["chicken", "pig", "sheep", "cow"] as const;

/** Hard cap on animals per pen (keeps the object budget phone-cheap). */
const MAX_PEN_ANIMALS = 4;

/** Deterministic Fisher-Yates shuffle over a copy of `items`. */
function seededShuffle<T>(items: readonly T[], rng: () => number): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

/**
 * The tiles in the square ring band at Chebyshev distance `minD..maxD` beyond
 * a settlement's walls: for d = minD..maxD, walk the square perimeter at
 * distance r+d (north edge west->east, east edge, south edge east->west,
 * west edge — no corner repeats). Deterministic order, no diagonals.
 */
function ringTiles(
  cx: number,
  cz: number,
  r: number,
  minD: number,
  maxD: number,
): { tx: number; tz: number }[] {
  const out: { tx: number; tz: number }[] = [];
  for (let d = minD; d <= maxD; d++) {
    const e = r + d;
    for (let dx = -e; dx <= e; dx++) out.push({ tx: cx + dx, tz: cz - e });
    for (let dz = -e + 1; dz <= e - 1; dz++) out.push({ tx: cx + e, tz: cz + dz });
    for (let dx = e; dx >= -e; dx--) out.push({ tx: cx + dx, tz: cz + e });
    for (let dz = e - 1; dz >= -e + 1; dz--) out.push({ tx: cx - e, tz: cz + dz });
  }
  return out;
}

/**
 * Plan every settlement's farm ring (Part B §2i B2, user design note: "farms
 * next to and around the towns and cities"). Pure + deterministic: the same
 * settlements always yield the same fields, orchards, and pens.
 *
 * Each city draws 2-3 patches, each town 1-2 (villages keep no farmland —
 * their pen lives inside the walls beside the inn). Patches seed onto the
 * ring of tiles just outside the walls (Chebyshev r+1..r+4) on natural,
 * clean ground only (no water, no mountains, no Veil — the same standard the
 * site rects hold to). A shared claimed set keeps neighbouring farm rings
 * from stacking patches on the same tiles, and no patch lands inside any
 * settlement's rect or the home town's.
 *
 * The home town is planned too (radius 7, same as makeTownSite) under the
 * key `"town"` — the scene synthesizes it as a town-tier pseudo-settlement
 * so its ring follows the same rules as every generated town's. `startTown`
 * is its center tile; without it, only the generated settlements are planned.
 */
export function generateFarmPlans(
  settlements: Settlement[],
  startTown?: { tx: number; tz: number },
): Map<string, FarmPlan> {
  const plans = new Map<string, FarmPlan>();
  const claimed = new Set<string>();

  const townPseudo: Settlement | null = startTown
    ? {
        id: "town",
        kind: "town",
        name: "",
        tx: startTown.tx,
        tz: startTown.tz,
        radius: 7,
        biome: "",
        gates: [], // gates are world queries; farm planning never reads them
      }
    : null;
  // Deterministic planning order: home town first, then the settlements.
  const fabric = townPseudo ? [townPseudo, ...settlements] : settlements;

  /** Rect tiles no patch may touch: every fabric rect (incl. the home town). */
  const rects: SiteRect[] = fabric.map((s) => ({
    tx0: s.tx - s.radius,
    tz0: s.tz - s.radius,
    tx1: s.tx + s.radius,
    tz1: s.tz + s.radius,
  }));
  const inAnyRect = (tx: number, tz: number): boolean =>
    rects.some((r) => tx >= r.tx0 && tx <= r.tx1 && tz >= r.tz0 && tz <= r.tz1);

  // South-gate approach corridors: the road in (and the hero's first walk
  // out) threads the gate's 3-column line for a few tiles — no orchard tree
  // or pen fence may ever stand there, or the anchor would have to spiral
  // around its own doorstep. Every fabric settlement's corridor is protected.
  const inAnyCorridor = (tx: number, tz: number): boolean =>
    fabric.some(
      (o) =>
        Math.abs(tx - o.tx) <= 1 &&
        tz >= o.tz + o.radius + 1 &&
        tz <= o.tz + o.radius + 4,
    );

  for (const s of fabric) {
    if (s.kind === "village") continue; // farms are for towns and cities
    const rng = mulberry32(hashString(`${s.id}|fabric`));
    const plan: FarmPlan = { grounds: [], objects: [] };

    const kinds = seededShuffle(["corn", "orchard", "pasture"] as const, rng);
    const want = s.kind === "city" ? 2 + Math.floor(rng() * 2) : 1 + Math.floor(rng() * 2);

    for (const kind of kinds.slice(0, want)) {
      const { w, h } = PATCH_SIZE[kind][s.kind];
      // Candidate anchors: the ring tiles, shuffled, tried as patch corners.
      const ring = ringTiles(s.tx, s.tz, s.radius, 1, 4);
      for (const anchor of seededShuffle(ring, rng)) {
        if (
          placeFarmPatch(
            s,
            kind,
            w,
            h,
            anchor.tx,
            anchor.tz,
            plan,
            claimed,
            rng,
            inAnyRect,
            inAnyCorridor,
          )
        ) {
          break;
        }
      }
    }
    plans.set(s.id, plan);
  }
  return plans;
}

/**
 * Try to seed one farm patch with its top-left corner at (ax, az): every
 * footprint tile must be clean natural ground (no water / mountain / Veil)
 * that nobody has claimed, that lies outside every settlement rect, and that
 * stands clear of every south-gate approach corridor. On success the tiles
 * are claimed and the patch's ground + structures are pushed onto `plan`.
 * Returns false when the anchor doesn't work (the caller tries the next
 * candidate).
 */
function placeFarmPatch(
  s: Settlement,
  kind: FarmPatchKind,
  w: number,
  h: number,
  ax: number,
  az: number,
  plan: FarmPlan,
  claimed: Set<string>,
  rng: () => number,
  inAnyRect: (tx: number, tz: number) => boolean,
  inAnyCorridor: (tx: number, tz: number) => boolean,
): boolean {
  const tiles: { tx: number; tz: number }[] = [];
  for (let dz = 0; dz < h; dz++) {
    for (let dx = 0; dx < w; dx++) {
      const tx = ax + dx;
      const tz = az + dz;
      if (inAnyRect(tx, tz)) return false;
      if (inAnyCorridor(tx, tz)) return false;
      if (claimed.has(`${tx},${tz}`)) return false;
      const d = describeTile(tx, tz);
      if (d.water !== "none" || d.biome === "mountain" || isVeilTile(tx, tz)) return false;
      tiles.push({ tx, tz });
    }
  }

  // Commit the tiles before writing anything (a rejected patch claims nothing).
  for (const t of tiles) claimed.add(`${t.tx},${t.tz}`);

  if (kind === "corn") {
    // Golden rows — ground only; the terrain layer paints the crop texture.
    for (const t of tiles) plan.grounds.push({ tx: t.tx, tz: t.tz, ground: "corn" });
    return true;
  }

  if (kind === "orchard") {
    // Pasture grass under the trees; a fruit tree on every tile (solid).
    for (const t of tiles) {
      plan.grounds.push({ tx: t.tx, tz: t.tz, ground: "pasture" });
      plan.objects.push({ kind: "orchard", tx: t.tx, tz: t.tz });
    }
    return true;
  }

  // Pasture: fence the footprint perimeter, leave a gate facing the
  // settlement, stamp pasture ground inside, and let the animals graze.
  for (const t of tiles) plan.grounds.push({ tx: t.tx, tz: t.tz, ground: "pasture" });

  const isBorder = (tx: number, tz: number): boolean =>
    tx === ax || tx === ax + w - 1 || tz === az || tz === az + h - 1;

  // The gate: the border tile closest to the settlement center (ties break
  // by scan order — deterministic).
  let gate = tiles[0];
  let best = Infinity;
  for (const t of tiles) {
    if (!isBorder(t.tx, t.tz)) continue;
    const d = Math.max(Math.abs(t.tx - s.tx), Math.abs(t.tz - s.tz));
    if (d < best) {
      best = d;
      gate = t;
    }
  }
  for (const t of tiles) {
    if (!isBorder(t.tx, t.tz)) continue;
    if (t.tx === gate.tx && t.tz === gate.tz) continue; // the pen gate
    plan.objects.push({ kind: "fence", tx: t.tx, tz: t.tz });
  }

  // Livestock: one animal per interior tile, capped for the object budget.
  const interior = tiles.filter((t) => !isBorder(t.tx, t.tz));
  const count = Math.min(interior.length, MAX_PEN_ANIMALS);
  for (let i = 0; i < count; i++) {
    const t = interior[Math.floor(rng() * interior.length)];
    plan.objects.push({
      kind: "livestock",
      tx: t.tx,
      tz: t.tz,
      text: PASTURE_ANIMALS[Math.floor(rng() * PASTURE_ANIMALS.length)],
    });
  }
  return true;
}

/** Curated inn names (flavor — every settlement and roadside inn is a tavern). */
const INN_NAMES = [
  "The Gilded Tankard",
  "The Weary Wolf",
  "The Hollow Oak",
  "The Crooked Antler",
  "The Tipsy Serpent",
  "The Drowned Stag",
  "The Brazen Hen",
  "The Old Anvil",
];

/**
 * A livestock pen: a 3x3 fence ring with a single gate tile facing
 * (gateDx, gateDz), and the horse kept inside. The gate never shares a tile
 * with the stable barn (an earlier draft parked the barn on the gate tile in
 * every tier, sealing the pen).
 */
function placePen(
  penCx: number,
  penCz: number,
  gateDx: number,
  gateDz: number,
  objects: SiteObject[],
): void {
  const penR = 1;
  for (let dz = -penR; dz <= penR; dz++) {
    for (let dx = -penR; dx <= penR; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== penR) continue; // interior only
      if (dx === gateDx && dz === gateDz) continue; // the pen gate
      objects.push({ kind: "fence", tx: penCx + dx, tz: penCz + dz });
    }
  }
  objects.push({ kind: "livestock", tx: penCx, tz: penCz, text: "horse" });
}

/**
 * The inn + stable annex every settlement hosts (user design note: "pubs and
 * inns in towns and cities ... usually have stables attached to them"). The
 * inn building and the stable barn are solid; a one-tile pen gate (fence
 * ring with a single gap) keeps the horse in the yard. Layouts are hand-placed
 * per tier and verified tile-clear of the existing structures (the sim harness
 * asserts no object-on-object overlaps, and the road anchors treat these as
 * walls):
 *
 *  - **city** (walled, r=8): the annex fills the southeast quarter INSIDE the
 *    walls — inn + barn side by side, pen tucked south of them, gate facing
 *    the open plaza. The city's east house moved out of the way (cz-2).
 *  - **town** (open, r=6): southwest corner, off the south gate's walking
 *    line — inn + barn, pen south of them, gate facing west.
 *  - **village** (open, r=4): inn just north of the south-gate line, barn to
 *    its west, pen south of the barn — the gate faces east, clear of the
 *    road gate column (cx) so the road in never meets a pen fence.
 */
function addInnAndStable(
  s: Settlement,
  cx: number,
  cz: number,
  objects: SiteObject[],
): void {
  // Deterministic inn name from the settlement id (same seed, same tavern).
  const h = Math.abs(hashString(`${s.id}|inn`));
  const innName = INN_NAMES[h % INN_NAMES.length];
  const innId = `inn:${s.id}`;

  let innTx: number;
  let innTz: number;
  let barnTx: number;
  let barnTz: number;
  let penCx: number;
  let penCz: number;
  let gateDx: number;
  let gateDz: number;
  if (s.kind === "city") {
    innTx = cx + 4;
    innTz = cz + 4;
    barnTx = cx + 5; // east of the inn — attached, never on the pen gate
    barnTz = cz + 4;
    penCx = cx + 4;
    penCz = cz + 6; // 3x3 pen south of the inn+barn row, inside the walls
    gateDx = -1; // gate faces west, onto the open plaza
    gateDz = 0;
  } else if (s.kind === "town") {
    innTx = cx - 4;
    innTz = cz + 3;
    barnTx = cx - 5; // west of the inn
    barnTz = cz + 3;
    penCx = cx - 4;
    penCz = cz + 5; // 3x3 pen south of the inn+barn row
    gateDx = -1; // gate faces west
    gateDz = 0;
  } else {
    innTx = cx - 1;
    innTz = cz + 1;
    barnTx = cx - 2; // west of the inn
    barnTz = cz + 1;
    penCx = cx - 2;
    penCz = cz + 3; // 3x3 pen south of the barn — clear of the road-gate column
    gateDx = 1; // gate faces east
    gateDz = 0;
  }

  objects.push({ kind: "inn", tx: innTx, tz: innTz, id: innId, text: innName });
  objects.push({ kind: "stable", tx: barnTx, tz: barnTz });
  placePen(penCx, penCz, gateDx, gateDz, objects);
}

/**
 * The home town's inn (Part B §2i B2): the starting hamlet is a town too, so
 * it hosts a tavern — but its 15x15 layout (houses ringing the well) leaves no
 * room for the generated towns' southwest annex, so the home town gets its own
 * verified spot: the open southwest quadrant, off the south gate's walking
 * line (columns cx-1..cx+1) and clear of the (cx-4, cz+3) house.
 */
function addHomeTownInn(cx: number, cz: number, name: string, objects: SiteObject[]): void {
  objects.push({ kind: "inn", tx: cx - 3, tz: cz + 3, id: "inn:town", text: name });
  objects.push({ kind: "stable", tx: cx - 2, tz: cz + 3 });
  placePen(cx - 3, cz + 5, 1, 0, objects); // gate faces east, onto open ground
}

/**
 * Gateposts for the open hamlets (Part B §2i B2, user design note: "Walled
 * cities cut fence gaps at every gate; open hamlets mark them with
 * gateposts"). Every feature gate of a town/village gets a decorative
 * marker; cities rely on their fence gaps instead. Non-solid: the post pair
 * flanks the entrance, the walk-through tile stays clear.
 */
function addGateposts(s: Settlement, objects: SiteObject[]): void {
  if (s.kind === "city") return; // walled: fence gaps mark the gates
  for (const g of s.gates) {
    if (g.purpose === "road") continue; // the south road needs no marker
    objects.push({ kind: "gatepost", tx: g.tx, tz: g.tz, text: gatePurposeLabel(g.purpose) });
  }
}

/** Flavor label for a feature gate (rendered faintly above the gatepost). */
function gatePurposeLabel(purpose: "forest" | "water" | "farm"): string {
  if (purpose === "forest") return "To the hunting woods";
  if (purpose === "water") return "To the fishing waters";
  return "To the fields";
}

/** Peddler names for the city markets (flavor — the shop itself is global). */
const CITY_VENDOR_NAMES = [
  "Sela the trader",
  "Marla of the road",
  "Hob's wares",
  "Dusa the peddler",
  "Old Tam",
  "Vex Brightcoin",
];

/**
 * A generated settlement (Part B §2i B2) as a functional site. All tiers keep
 * `kind: "town"` — safe built ground, a south-gate anchor, no encounters —
 * the tiers differ in layout:
 *  - **city**: walled (fence ring + south gate gap, which is exactly where the
 *    road network anchors), central well, houses ringing the well, and a
 *    peddler at the well-side (generic shop, unique name);
 *  - **town**: open hamlet — no fence, a well, four houses off the gate line;
 *  - **village**: two huts and a sign — the sign is the landmark.
 * Every tier gets a name sign just inside the south gate, off the walking
 * line, reading the settlement's name.
 */
export function makeSettlementSite(s: Settlement, plan?: FarmPlan): Site {
  const { tx: cx, tz: cz, radius: r } = s;
  const objects: SiteObject[] = [];

  if (s.kind === "city") {
    objects.push(...fenceRing(cx, cz, r, s.gates));
    objects.push({ kind: "well", tx: cx, tz: cz });
    // Houses ring the well; the gate corridor (columns cx-1..cx+1 south of the
    // well) stays clear so the road in walks straight to the center. The
    // southeast house sits high on the east wall (cz-2) to leave the inn +
    // stable annex (addInnAndStable) room in the southeast quarter.
    objects.push(
      { kind: "house", tx: cx - 5, tz: cz - 5 },
      { kind: "house", tx: cx + 5, tz: cz - 5 },
      { kind: "house", tx: cx - 5, tz: cz },
      { kind: "house", tx: cx + 5, tz: cz },
      { kind: "house", tx: cx - 5, tz: cz + 4 },
      { kind: "house", tx: cx + 6, tz: cz - 2 },
      { kind: "house", tx: cx, tz: cz - 6 },
    );
    // A peddler works the well-side of every city. The name is picked
    // deterministically from the settlement id (same seed, same peddler).
    let h = 0;
    for (let i = 0; i < s.id.length; i++) h = (h * 31 + s.id.charCodeAt(i)) | 0;
    objects.push({
      kind: "vendor",
      tx: cx - 2,
      tz: cz + 2,
      id: `vendor:${s.id}`,
      text: CITY_VENDOR_NAMES[Math.abs(h) % CITY_VENDOR_NAMES.length],
    });
  } else if (s.kind === "town") {
    objects.push({ kind: "well", tx: cx, tz: cz });
    objects.push(
      { kind: "house", tx: cx - 3, tz: cz - 3 },
      { kind: "house", tx: cx + 3, tz: cz - 3 },
      { kind: "house", tx: cx - 3, tz: cz + 2 },
      { kind: "house", tx: cx + 3, tz: cz + 2 },
    );
  } else {
    objects.push(
      { kind: "house", tx: cx - 2, tz: cz - 1 },
      { kind: "house", tx: cx + 2, tz: cz - 1 },
    );
  }

  // The name sign: two tiles inside the south edge, offset off the gate's
  // walking line (the gate tile itself is (cx, cz + r)).
  objects.push({ kind: "sign", tx: cx + 2, tz: cz + r - 2, text: s.name });

  // Settlement fabric (B2): the inn + stable annex in every tier, gateposts
  // marking the feature entrances of the open hamlets (cities rely on their
  // fence gaps), and the farm ring — ground stamps ride on `grounds` (the
  // biome-override seam), the trees / pens / livestock are objects.
  addInnAndStable(s, cx, cz, objects);
  addGateposts(s, objects);
  if (plan) {
    objects.push(...plan.objects);
  }

  return {
    id: s.id,
    // Functional town: safe, built ground, gate anchor — tier differences are
    // layout-only, so every consumer (respawn, minimap, safe zones) already
    // handles these without new branches.
    kind: "town",
    name: s.name,
    rect: { tx0: cx - r, tz0: cz - r, tx1: cx + r, tz1: cz + r },
    biome: "town",
    safe: true,
    objects,
    grounds: plan && plan.grounds.length > 0 ? plan.grounds : undefined,
  };
}

/**
 * Build the world's site list for a run. The tutorial is always at the origin;
 * the town sits at `townTile` (persisted across saves so the same town is
 * restored). Names are stable once chosen (the caller passes the saved name).
 * `townPlan` is the home town's farm ring from the world's farm planner
 * (keyed "town") — the scene synthesizes the home town as a town-tier
 * pseudo-settlement so its ring follows the same rules as every other.
 */
export function generateSites(
  townTile: { tx: number; tz: number },
  townName?: string,
  townPlan?: FarmPlan,
): Site[] {
  return [makeTutorialSite(), makeTownSite(townTile, townName, townPlan)];
}

/**
 * The pure site-solidity map (Milestone 6, §2h): the tile keys of every site
 * structure that blocks movement. Fence rings, house walls, wells, and the
 * settlement fabric's solid buildings (inns, stable barns, orchard trees)
 * are solid; the portal stays walkable (stepping on it is how travel works),
 * signs, NPCs, gateposts, and livestock never block (soft clutter + tap
 * targets), and practice dummies are enemies, not terrain. Keys are
 * `"tx,tz"` strings — the same convention pathfind.ts uses — so the scene can
 * wire the set straight into the solidity query's `siteSolid` hook.
 */
export function buildSiteSoliditySet(sites: Site[]): Set<string> {
  const solid = new Set<string>();
  for (const site of sites) {
    for (const obj of site.objects) {
      if (
        obj.kind === "fence" ||
        obj.kind === "house" ||
        obj.kind === "well" ||
        obj.kind === "inn" ||
        obj.kind === "stable" ||
        obj.kind === "orchard"
      ) {
        solid.add(`${obj.tx},${obj.tz}`);
      }
    }
  }
  return solid;
}
/**
 * buildings.ts — Part B §2i B3b: multi-tile building footprints + deterministic
 * furnished interiors (Ultima VII / Tibia inspired).
 *
 * Pure module: no Phaser, no scene state. Everything is derived from the
 * building id (a stable string seeded from the settlement id), so the same
 * world seed always yields the same townscape — the world stays 100%
 * procedurally generated.
 *
 * Model
 * -----
 * A `BuildingSpec` is a w×h tile footprint anchored at its top-left tile
 * (`tx, tz`). The perimeter ring is WALL (solid); exactly one ring tile is
 * the DOOR (walkable, the enter/exit tile); everything inside is FLOOR
 * (walkable) dressed with furniture and, for the bigger inns, a partition
 * wall with a doorway that separates the rent rooms from the tavern floor.
 *
 * Solidity is derived, never hand-listed: `buildingSolidTiles` returns the
 * wall ring (minus the door), the partition segments (minus their gaps), and
 * every solid furniture tile as `"tx,tz"` world keys — the same convention
 * `buildSiteSoliditySet` uses, so the single-truth `describeTile` seam keeps
 * terrain, minimap, A*, combat, and occlusion in agreement for free.
 */

import { hashString, mulberry32 } from "./settlements";

// --- Vocabulary ---------------------------------------------------------------

/** Building archetypes. Each has a footprint + interior recipe. */
export type BuildingKind = "house" | "hut" | "shop" | "inn";

/** Which perimeter side carries the door. South is the default (towns face
 * their gates/plazas from the south edge of the footprint). */
export type DoorSide = "n" | "s" | "e" | "w";

/** Wall dressing variant — deterministic per building id. */
export type WallStyle = "plaster" | "stone" | "timber";

/** Roof dressing variant — deterministic per building id. */
export type RoofStyle = "thatch" | "tile" | "shingle" | "slate";

/** Interior floor dressing. */
export type FloorStyle = "boards" | "stone" | "dirt";

export type FurnitureKind =
  | "bed" // solid — sleep prop (inns / houses)
  | "table" // solid
  | "chair" // walkable clutter beside a table
  | "shelf" // solid — bookshelf / wares shelf
  | "counter" // solid — shop counter (2 tiles wide)
  | "bar" // solid — tavern bar (2 tiles wide)
  | "stool" // walkable — bar stool
  | "crate" // solid
  | "barrel" // solid
  | "hearth" // solid — corner hearth (houses)
  | "rug" // walkable overlay (never blocks)
  | "plant" // walkable clutter
  | "partition"; // solid interior wall segment (generated from PartitionSeg)

/** One furniture piece, footprint-RELATIVE coordinates (0 = top-left). */
export interface FurnitureItem {
  kind: FurnitureKind;
  /** Relative tile of the piece's top-left tile. */
  tx: number;
  tz: number;
  /** Occupied size in tiles (default 1×1). */
  w: number;
  h: number;
  /** Blocks movement? Rugs/chairs/stools/plants are walkable dressing. */
  solid: boolean;
  /** Deterministic art variant (0..2) for the renderer. */
  variant: number;
}

/** An interior wall run (inns): solid tiles along one axis with an optional
 * doorway gap. Coordinates are footprint-relative. */
export interface PartitionSeg {
  axis: "h" | "v";
  /** Inclusive start coordinate along `axis`. */
  from: number;
  /** Inclusive end coordinate along `axis`. */
  to: number;
  /** The fixed coordinate on the other axis. */
  cross: number;
  /** Optional doorway gap: the tile at this coordinate (along `axis`) stays
   * walkable. Undefined = a sealed run (never generated for interiors). */
  gapAt?: number;
}

export interface InteriorPlan {
  floor: FloorStyle;
  /** Walkable rug overlays (footprint-relative). */
  rugs: { tx: number; tz: number; w: number; h: number; variant: number }[];
  furniture: FurnitureItem[];
  partitions: PartitionSeg[];
}

export interface BuildingSpec {
  /** Stable id — everything deterministic hangs off this (e.g. "inn:city-3"). */
  id: string;
  kind: BuildingKind;
  /** Display name (inns get tavern names; shops get "General Store" flavor). */
  name?: string;
  /** Footprint anchor: TOP-LEFT tile. World pixels = (tx*TILE, tz*TILE). */
  tx: number;
  tz: number;
  /** Footprint size in tiles (both ≥ 2; interior = footprint minus ring). */
  w: number;
  h: number;
  doorSide: DoorSide;
  /** 0-based offset of the door along its side (within 1..size-2). */
  doorOffset: number;
  wall: WallStyle;
  roof: RoofStyle;
  interior: InteriorPlan;
}

/** Default footprints per kind (the renderer + interiors adapt to w/h). */
export const DEFAULT_FOOTPRINT: Record<BuildingKind, { w: number; h: number }> = {
  house: { w: 4, h: 4 },
  hut: { w: 4, h: 4 },
  shop: { w: 5, h: 4 },
  inn: { w: 6, h: 5 },
};

// --- Construction ---------------------------------------------------------------

export interface MakeBuildingInput {
  id: string;
  kind: BuildingKind;
  /** Top-left tile. */
  tx: number;
  tz: number;
  /** Override the kind's default footprint. */
  w?: number;
  h?: number;
  /** Door side (default south). */
  doorSide?: DoorSide;
  /** Door offset along the side; defaults to a deterministic centered pick. */
  doorOffset?: number;
  name?: string;
}

/**
 * Build a deterministic building spec. Style (walls, roof, floor, door
 * offset, furniture placement) all derive from `hashString(id)`, so the same
 * settlement always produces the same townscape while different settlements
 * visibly differ.
 */
export function makeBuilding(input: MakeBuildingInput): BuildingSpec {
  const def = DEFAULT_FOOTPRINT[input.kind];
  const w = input.w ?? def.w;
  const h = input.h ?? def.h;
  const rng = mulberry32(hashString(`${input.id}|style`));

  const walls: WallStyle[] = ["plaster", "timber", "stone"];
  const roofs: RoofStyle[] =
    input.kind === "inn" ? ["shingle", "tile", "slate"] : ["thatch", "tile", "shingle"];

  // Door: south by default (footprints face the town's gates/plazas). The
  // offset avoids the corners; deterministic per id.
  const doorSide = input.doorSide ?? "s";
  const sideLen = doorSide === "n" || doorSide === "s" ? w : h;
  const doorOffset =
    input.doorOffset ?? (sideLen >= 4 ? 1 + Math.floor(rng() * (sideLen - 2)) : Math.floor(sideLen / 2));

  const spec: BuildingSpec = {
    id: input.id,
    kind: input.kind,
    name: input.name,
    tx: input.tx,
    tz: input.tz,
    w,
    h,
    doorSide,
    doorOffset: Math.max(1, Math.min(sideLen - 2, doorOffset)),
    wall: walls[Math.floor(rng() * walls.length)] ?? "plaster",
    roof: roofs[Math.floor(rng() * roofs.length)] ?? "thatch",
    // interior filled below (needs the final spec fields).
    interior: { floor: "boards", rugs: [], furniture: [], partitions: [] },
  };
  spec.interior = generateInterior(spec);
  return spec;
}

// --- Tile derivation ---------------------------------------------------------------

/** World tile of the door (the enter/exit tile). */
export function doorTile(spec: BuildingSpec): { tx: number; tz: number } {
  switch (spec.doorSide) {
    case "n":
      return { tx: spec.tx + spec.doorOffset, tz: spec.tz };
    case "s":
      return { tx: spec.tx + spec.doorOffset, tz: spec.tz + spec.h - 1 };
    case "w":
      return { tx: spec.tx, tz: spec.tz + spec.doorOffset };
    case "e":
      return { tx: spec.tx + spec.w - 1, tz: spec.tz + spec.doorOffset };
  }
}

/** Every footprint tile as a world key (walls + floor + door). */
export function buildingAllTiles(spec: BuildingSpec): Set<string> {
  const out = new Set<string>();
  for (let dz = 0; dz < spec.h; dz++) {
    for (let dx = 0; dx < spec.w; dx++) {
      out.add(`${spec.tx + dx},${spec.tz + dz}`);
    }
  }
  return out;
}

/** True when (tx, tz) lies on the footprint's perimeter ring (a wall tile,
 * possibly the door). */
export function isWallTile(spec: BuildingSpec, tx: number, tz: number): boolean {
  const dx = tx - spec.tx;
  const dz = tz - spec.tz;
  if (dx < 0 || dx >= spec.w || dz < 0 || dz >= spec.h) return false;
  return dx === 0 || dx === spec.w - 1 || dz === 0 || dz === spec.h - 1;
}

/**
 * The building's movement-blocking tiles as world keys: the wall ring minus
 * the door, the partition runs minus their doorway gaps, and every solid
 * furniture tile. This is the set `buildSiteSoliditySet` unions into the
 * site-solid map, so routing, stepping, A*, and combat all agree with what
 * the renderer draws.
 */
export function buildingSolidTiles(spec: BuildingSpec): Set<string> {
  const solid = new Set<string>();
  const door = doorTile(spec);

  // Wall ring, minus the door tile.
  for (let dz = 0; dz < spec.h; dz++) {
    for (let dx = 0; dx < spec.w; dx++) {
      const onRing = dx === 0 || dx === spec.w - 1 || dz === 0 || dz === spec.h - 1;
      if (!onRing) continue;
      const tx = spec.tx + dx;
      const tz = spec.tz + dz;
      if (tx === door.tx && tz === door.tz) continue; // the doorway stays open
      solid.add(`${tx},${tz}`);
    }
  }

  // Partition interior walls, minus their gaps.
  for (const p of spec.interior.partitions) {
    for (let c = p.from; c <= p.to; c++) {
      if (p.gapAt !== undefined && c === p.gapAt) continue; // doorway
      const tx = p.axis === "h" ? spec.tx + c : spec.tx + p.cross;
      const tz = p.axis === "h" ? spec.tz + p.cross : spec.tz + c;
      solid.add(`${tx},${tz}`);
    }
  }

  // Solid furniture.
  for (const f of spec.interior.furniture) {
    if (!f.solid) continue;
    for (let dz = 0; dz < f.h; dz++) {
      for (let dx = 0; dx < f.w; dx++) {
        solid.add(`${spec.tx + f.tx + dx},${spec.tz + f.tz + dz}`);
      }
    }
  }

  return solid;
}

/**
 * The building's walkable interior tiles as world keys — everything inside
 * the wall ring that is not blocked by furniture or partitions. The door
 * tile itself is included (it is walkable). Used by the verification sim to
 * assert the interior is reachable ONLY through the door.
 */
export function buildingInteriorTiles(spec: BuildingSpec): Set<string> {
  const open = new Set<string>();
  const blocked = buildingSolidTiles(spec);
  for (let dz = 1; dz < spec.h - 1; dz++) {
    for (let dx = 1; dx < spec.w - 1; dx++) {
      const key = `${spec.tx + dx},${spec.tz + dz}`;
      if (!blocked.has(key)) open.add(key);
    }
  }
  open.add(`${doorTile(spec).tx},${doorTile(spec).tz}`);
  return open;
}

// --- Interior generation (deterministic per building id) --------------------------

/**
 * Dress the interior of a finished spec: floor material, a rug, the kind's
 * furniture set, and (inns big enough for it) a partition wall with a
 * doorway separating the rent rooms from the tavern floor.
 *
 * Placement is candidate-ordered + rng-shuffled, so layouts vary per building
 * but never overlap, never seal the door vestibule, and always leave a walk
 * from the door to every open tile (the sim asserts this).
 */
function generateInterior(spec: BuildingSpec): InteriorPlan {
  const rng = mulberry32(hashString(`${spec.id}|interior`));
  const { w, h } = spec;

  // Floor material by kind (village huts are dirt-floored; the rest board).
  const floor: FloorStyle = spec.kind === "hut" ? "dirt" : spec.kind === "shop" ? "boards" : "boards";

  const door = doorTile(spec);
  // Vestibule: the interior tile directly inside the door (kept clear).
  const vestDx = door.tx - spec.tx;
  const vestDz = door.tz - spec.tz;
  const insideDx = Math.max(1, Math.min(w - 2, vestDx));
  const insideDz = Math.max(1, Math.min(h - 2, vestDz));

  /** Occupancy grid (footprint-relative). Rugs don't occupy. */
  const occ: boolean[][] = Array.from({ length: h }, () => Array<boolean>(w).fill(false));
  const reserve = (dx: number, dz: number): void => {
    if (dx >= 0 && dx < w && dz >= 0 && dz < h) occ[dz][dx] = true;
  };
  const free = (dx: number, dz: number, fw: number, fh: number): boolean => {
    for (let z = dz; z < dz + fh; z++) {
      for (let x = dx; x < dx + fw; x++) {
        if (x < 1 || x > w - 2 || z < 1 || z > h - 2) return false; // interior only
        if (occ[z][x]) return false;
      }
    }
    return true;
  };
  const take = (dx: number, dz: number, fw: number, fh: number): void => {
    for (let z = dz; z < dz + fh; z++) {
      for (let x = dx; x < dx + fw; x++) occ[z][x] = true;
    }
  };

  const furniture: FurnitureItem[] = [];
  const rugs: InteriorPlan["rugs"] = [];
  const partitions: PartitionSeg[] = [];

  // Reserve the door + vestibule so nothing blocks the entry.
  reserve(vestDx, vestDz);
  reserve(insideDx, insideDz);

  // Keep the door's wall line clear: the tile beside the door on its own wall
  // run, plus the two interior tiles flanking the vestibule. Without this, a
  // corner bed (or bar/counter) can wall off the entry nook — the sim caught
  // exactly that (interior tile unreachable from the door).
  const doorOnHorizontal = spec.doorSide === "n" || spec.doorSide === "s";
  if (doorOnHorizontal) {
    reserve(door.tx - spec.tx - 1, vestDz);
    reserve(door.tx - spec.tx + 1, vestDz);
    reserve(insideDx - 1, insideDz);
    reserve(insideDx + 1, insideDz);
  } else {
    reserve(vestDx, door.tz - spec.tz - 1);
    reserve(vestDx, door.tz - spec.tz + 1);
    reserve(insideDx, insideDz - 1);
    reserve(insideDx, insideDz + 1);
  }

  // Candidate interior tiles, rng-shuffled for varied-but-stable layouts.
  const candidates: { dx: number; dz: number }[] = [];
  for (let dz = 1; dz < h - 1; dz++) {
    for (let dx = 1; dx < w - 1; dx++) candidates.push({ dx, dz });
  }
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }

  /** Place a piece at the first free candidate (optionally near a bias tile). */
  const place = (
    kind: FurnitureKind,
    fw: number,
    fh: number,
    solid: boolean,
    bias?: { dx: number; dz: number },
  ): FurnitureItem | null => {
    const order = bias
      ? [
          ...candidates.filter((c) => Math.abs(c.dx - bias.dx) <= 1 && Math.abs(c.dz - bias.dz) <= 1),
          ...candidates,
        ]
      : candidates;
    for (const c of order) {
      if (free(c.dx, c.dz, fw, fh)) {
        take(c.dx, c.dz, fw, fh);
        const item: FurnitureItem = {
          kind,
          tx: c.dx,
          tz: c.dz,
          w: fw,
          h: fh,
          solid,
          variant: Math.floor(rng() * 3),
        };
        furniture.push(item);
        return item;
      }
    }
    return null;
  };

  // --- Kind recipes -------------------------------------------------------------

  if (spec.kind === "inn") {
    // Big inns get a partition wall splitting the rent rooms (north strip)
    // from the tavern floor (south of the wall), with the doorway aligned to
    // the main door so the hero walks straight through.
    const canPartition = w >= 6 && h >= 5;
    if (canPartition) {
      const gapDx = Math.max(1, Math.min(w - 2, vestDx)); // doorway under the door
      partitions.push({ axis: "h", from: 1, to: w - 2, cross: 2, gapAt: gapDx });
      // Mark the partition run occupied (the gap stays open).
      for (let dx = 1; dx <= w - 2; dx++) {
        if (dx === gapDx) continue;
        reserve(dx, 2);
      }
      // Rent rooms: beds along the north wall of the back room.
      const beds = Math.max(1, Math.min(3, Math.floor((w - 2) / 2)));
      for (let i = 0; i < beds; i++) {
        place("bed", 1, 1, true, { dx: 1 + i * 2, dz: 1 });
      }
      // Tavern floor (south of the partition): bar + tables + stools.
      place("bar", 2, 1, true, { dx: w - 3, dz: h - 2 });
      const tables = w >= 7 ? 2 : 1;
      for (let i = 0; i < tables; i++) place("table", 1, 1, true);
      place("stool", 1, 1, false);
      place("plant", 1, 1, false);
    } else {
      // Small inn: one open hall — bar, a table or two, a bed alcove.
      place("bar", 2, 1, true, { dx: w - 3, dz: h - 2 });
      place("table", 1, 1, true);
      if (w * h >= 20) place("table", 1, 1, true);
      place("bed", 1, 1, true, { dx: 1, dz: 1 });
      place("stool", 1, 1, false);
    }
  } else if (spec.kind === "shop") {
    // Shop: counter across the back, shelves + crates along the sides, the
    // customer floor left open.
    place("counter", 2, 1, true, { dx: Math.floor(w / 2) - 1, dz: 1 });
    place("shelf", 1, 1, true, { dx: 1, dz: 1 });
    if (w >= 5) place("shelf", 1, 1, true, { dx: w - 2, dz: 1 });
    place("crate", 1, 1, true);
    place("barrel", 1, 1, true);
    place("plant", 1, 1, false);
  } else {
    // house / hut: bed in a back corner, table + chair, shelf, hearth, rug.
    place("bed", 1, 1, true, { dx: 1, dz: 1 });
    place("table", 1, 1, true);
    place("chair", 1, 1, false);
    if (w >= 5 || h >= 5) place("shelf", 1, 1, true, { dx: w - 2, dz: 1 });
    if (spec.kind === "house" && w * h >= 20) place("hearth", 1, 1, true, { dx: w - 2, dz: h - 2 });
    place("plant", 1, 1, false);
  }

  // Rug: first free interior run (walkable overlay — never blocks anything).
  for (const c of candidates) {
    if (free(c.dx, c.dz, 2, 1) || free(c.dx, c.dz, 1, 1)) {
      const wide = free(c.dx, c.dz, 2, 1);
      rugs.push({ tx: c.dx, tz: c.dz, w: wide ? 2 : 1, h: 1, variant: Math.floor(rng() * 3) });
      break;
    }
  }

  // Reachability guarantee: a shuffled bed/table/bar can still pin an interior
  // nook shut (the sim caught exactly that in the inn rent rooms). Walk the
  // open tiles from the door and drop any solid piece whose removal rejoins
  // the walk — deterministic (same id, same removal order), so the interior
  // is ALWAYS fully connected from the doorway.
  for (let pass = 0; pass < 4; pass++) {
    const blockedSet = new Set<string>();
    for (const f of furniture) {
      if (!f.solid) continue;
      for (let z = f.tz; z < f.tz + f.h; z++) {
        for (let x = f.tx; x < f.tx + f.w; x++) blockedSet.add(`${x},${z}`);
      }
    }
    for (const p of partitions) {
      for (let c = p.from; c <= p.to; c++) {
        if (p.gapAt !== undefined && c === p.gapAt) continue;
        const x = p.axis === "h" ? c : p.cross;
        const z = p.axis === "h" ? p.cross : c;
        blockedSet.add(`${x},${z}`);
      }
    }
    // Door-relative walkable set over the interior ring.
    const ddx = Math.max(1, Math.min(w - 2, door.tx - spec.tx));
    const ddz = Math.max(1, Math.min(h - 2, door.tz - spec.tz));
    const seen = new Set<string>([`${ddx},${ddz}`]);
    const queue: { dx: number; dz: number }[] = [{ dx: ddx, dz: ddz }];
    while (queue.length > 0) {
      const cur = queue.pop()!;
      for (const [mx, mz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const nx = cur.dx + mx;
        const nz = cur.dz + mz;
        if (nx < 1 || nx > w - 2 || nz < 1 || nz > h - 2) continue;
        const key = `${nx},${nz}`;
        if (seen.has(key) || blockedSet.has(key)) continue;
        seen.add(key);
        queue.push({ dx: nx, dz: nz });
      }
    }
    // Every interior tile reachable? Done.
    let allReached = true;
    for (let dz = 1; dz < h - 1; dz++) {
      for (let dx = 1; dx < w - 2 + 1; dx++) {
        if (!blockedSet.has(`${dx},${dz}`) && !seen.has(`${dx},${dz}`)) {
          allReached = false;
          break;
        }
      }
      if (!allReached) break;
    }
    if (allReached) break;
    // Drop the last solid piece that borders an unreachable open tile.
    let removed = false;
    for (let i = furniture.length - 1; i >= 0 && !removed; i--) {
      const f = furniture[i];
      if (!f.solid) continue;
      for (let z = f.tz; z < f.tz + f.h && !removed; z++) {
        for (let x = f.tx; x < f.tx + f.w && !removed; x++) {
          for (const [mx, mz] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ] as const) {
            const nx = x + mx;
            const nz = z + mz;
            if (nx < 1 || nx > w - 2 || nz < 1 || nz > h - 2) continue;
            if (!blockedSet.has(`${nx},${nz}`) && !seen.has(`${nx},${nz}`)) {
              furniture.splice(i, 1);
              removed = true;
              break;
            }
          }
        }
      }
    }
    if (!removed) break; // only partitions remain — layouts guarantee their gaps
  }

  return { floor, rugs, furniture, partitions };
}

/**
 * Point the door at a new side/offset and re-dress the interior so the
 * vestibule reservation matches (sites.ts's door resolver calls this after
 * the layout is placed — the interior rng keys off the building id, so the
 * re-dress is deterministic).
 */
export function setDoor(spec: BuildingSpec, doorSide: DoorSide, doorOffset: number): void {
  const sideLen = doorSide === "n" || doorSide === "s" ? spec.w : spec.h;
  spec.doorSide = doorSide;
  spec.doorOffset = Math.max(1, Math.min(sideLen - 2, doorOffset));
  spec.interior = generateInterior(spec);
}
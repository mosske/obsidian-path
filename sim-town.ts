/**
 * TEMPORARY B1 harness #2 (delete before commit): zoomed map + town
 * reachability check for the finalist frequency sets.
 */
import SimplexNoise from "simplex-noise";

const WORLD_SEED = "obsidian-path-world";
const TILE = 64;
const VEIL_THRESHOLD = 0.52;
const RIVER_DEEP = 0.013;
const RIVER_SHALLOW = 0.034;
const FORD_THRESHOLD = 0.42;

interface FieldFreqs { h: number; hd: number; m: number; md: number; t: number; td: number; c: number; cd: number; p: number; pd: number }

function makeFields(freqs: FieldFreqs) {
  const heightNoise = new SimplexNoise(`${WORLD_SEED}-height`);
  const moistureNoise = new SimplexNoise(`${WORLD_SEED}-moisture`);
  const tempNoise = new SimplexNoise(`${WORLD_SEED}-temp`);
  const corruptionNoise = new SimplexNoise(`${WORLD_SEED}-veil`);
  const riverNoise = new SimplexNoise(`${WORLD_SEED}-rivers`);
  const riverWarpNoise = new SimplexNoise(`${WORLD_SEED}-riverwarp`);
  const fordNoise = new SimplexNoise(`${WORLD_SEED}-fords`);
  const passNoise = new SimplexNoise(`${WORLD_SEED}-passes`);
  const fbm = (n: SimplexNoise, x: number, z: number, freq: number, detail: number): number =>
    n.noise2D(x * freq, z * freq) * 0.72 + n.noise2D(x * freq * 2.7, z * freq * 2.7) * detail;
  const RIVER_FREQ = 0.00025;
  const WARP_AMP = 200;
  const WARP_FREQ = 0.0008;
  return {
    freqs,
    height: (x: number, z: number) => fbm(heightNoise, x, z, freqs.h, freqs.hd),
    moisture: (x: number, z: number) => fbm(moistureNoise, x + 913, z - 457, freqs.m, freqs.md),
    temp: (x: number, z: number) => fbm(tempNoise, x - 611, z + 289, freqs.t, freqs.td),
    corruption: (x: number, z: number) => fbm(corruptionNoise, x + 377, z + 811, freqs.c, freqs.cd),
    riverChannel: (x: number, z: number) => {
      const wx = x + WARP_AMP * riverWarpNoise.noise2D((x + 91) * WARP_FREQ, (z - 33) * WARP_FREQ);
      const wz = z + WARP_AMP * riverWarpNoise.noise2D((x - 57) * WARP_FREQ, (z + 71) * WARP_FREQ);
      return Math.abs(riverNoise.noise2D(wx * RIVER_FREQ, wz * RIVER_FREQ));
    },
    ford: (x: number, z: number) => fbm(fordNoise, x - 733, z + 419, 0.008, 0.18),
    pass: (x: number, z: number) => fbm(passNoise, x + 197, z - 631, freqs.p, freqs.pd),
  };
}
type Fields = ReturnType<typeof makeFields>;

/** Mirror of solidity.describeTile (natural world, no sites): solid + biome. */
function naturalTile(f: Fields, tx: number, tz: number, passThreshold: number): { solid: boolean; biome: string; pass: boolean } {
  const cx = (tx + 0.5) * TILE, cz = (tz + 0.5) * TILE;
  const height = f.height(cx, cz);
  const moisture = f.moisture(cx, cz);
  const temp = f.temp(cx, cz);
  const corruption = f.corruption(cx, cz);
  if (corruption > VEIL_THRESHOLD) {
    const biome = height > 0.25 ? "ember" : height < -0.25 ? "frost" : "obsidian";
    return { solid: false, biome, pass: false };
  }
  const channel = f.riverChannel(cx, cz);
  if (channel < RIVER_SHALLOW) {
    const deep = channel < RIVER_DEEP;
    const ford = deep && f.ford(cx, cz) > FORD_THRESHOLD;
    const biome = "water";
    return { solid: deep && !ford, biome, pass: false };
  }
  if (height > 0.6) {
    const pass = f.pass(cx, cz) > passThreshold;
    return { solid: !pass, biome: "mountain", pass };
  }
  if (height < -0.4) return { solid: true, biome: "water", pass: false };
  let biome: string;
  if (height < -0.32) biome = temp < -0.4 ? "snow" : "beach";
  else if (temp < -0.45) biome = "snow";
  else if (temp > 0.42 && moisture < -0.1) biome = "desert";
  else if (moisture > 0.35 && height < 0.08) biome = "marsh";
  else if (moisture > 0.18) biome = "forest";
  else biome = "plains";
  return { solid: false, biome, pass: false };
}

const COMFORTABLE = new Set(["plains", "forest", "beach", "desert"]);

/**
 * Town-placement candidate: BFS the walkable natural world from the tutorial
 * glade's edge; the town must be comfortable land in ring 24..64 that the BFS
 * reached on foot. Mirrors the planned pickTownTile rewrite.
 */
function pickTown(f: Fields, passThreshold: number): { tile: { tx: number; tz: number } | null; reached: number; candidates: number } {
  // Seed: the ring of natural tiles just outside the 19x19 glade (-9..9).
  const R = 9;
  // Safe packing for tiles within +-4000 of the origin (BFS stays ~150 tiles out).
  const pack = (tx: number, tz: number) => (tx + 4096) * 8192 + (tz + 4096);
  const unpackX = (k: number) => Math.floor(k / 8192) - 4096;
  const unpackZ = (k: number) => (k % 8192) - 4096;
  const seen = new Set<number>();
  const queue: number[] = [];
  const push = (tx: number, tz: number) => {
    const k = pack(tx, tz);
    if (seen.has(k)) return;
    seen.add(k);
    queue.push(k);
  };
  for (let d = -R - 1; d <= R + 1; d++) {
    push(d, -R - 1); push(d, R + 1); push(-R - 1, d); push(R + 1, d);
  }
  // BFS outward, only through walkable tiles (any biome — roads may cross
  // marsh/snow/veil ground, they just can't END there).
  const MAX = 60000;
  let head = 0;
  let expanded = 0;
  while (head < queue.length && expanded < MAX) {
    const k = queue[head++];
    expanded++;
    const tx = unpackX(k), tz = unpackZ(k);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = tx + dx, nz = tz + dz;
      const nk = pack(nx, nz);
      if (seen.has(nk)) continue;
      const t = naturalTile(f, nx, nz, passThreshold);
      if (t.solid) continue;
      seen.add(nk);
      queue.push(nk);
    }
  }
  // Candidates: reached tiles in ring 24..64 that are comfortable land.
  const candidates: { tx: number; tz: number }[] = [];
  for (const k of seen) {
    const tx = unpackX(k), tz = unpackZ(k);
    const dist = Math.max(Math.abs(tx), Math.abs(tz)); // Chebyshev ring, matches spiral
    if (dist < 24 || dist > 64) continue;
    if (COMFORTABLE.has(naturalTile(f, tx, tz, passThreshold).biome)) candidates.push({ tx, tz });
  }
  if (candidates.length === 0) return { tile: null, reached: seen.size, candidates: 0 };
  return { tile: candidates[Math.floor(Math.random() * candidates.length)], reached: seen.size, candidates: candidates.length };
}

/**
 * Reachable set from the tutorial glade edge, computed once (BFS over the
 * walkable natural world). Returns a Set of packed keys + the unpack helpers.
 */
function reachableFromGlade(f: Fields, passThreshold: number, max = 80000) {
  const R = 9;
  const pack = (tx: number, tz: number) => (tx + 4096) * 8192 + (tz + 4096);
  const seen = new Set<number>();
  const queue: number[] = [];
  const push = (tx: number, tz: number) => {
    const k = pack(tx, tz);
    if (seen.has(k)) return;
    seen.add(k);
    queue.push(k);
  };
  for (let d = -R - 1; d <= R + 1; d++) {
    push(d, -R - 1); push(d, R + 1); push(-R - 1, d); push(R + 1, d);
  }
  let head = 0;
  let expanded = 0;
  while (head < queue.length && expanded < max) {
    const k = queue[head++];
    expanded++;
    const tx = Math.floor(k / 8192) - 4096, tz = (k % 8192) - 4096;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nk = pack(tx + dx, tz + dz);
      if (seen.has(nk)) continue;
      if (naturalTile(f, tx + dx, tz + dz, passThreshold).solid) continue;
      seen.add(nk);
      queue.push(nk);
    }
  }
  return { seen, pack };
}

/**
 * Empirical check of the CURRENT spiral pickTownTile under a candidate: pick a
 * random bearing+distance (24..64), spiral outward (radius<24) for comfortable
 * land, then ask whether that tile is actually reachable from the glade. This
 * quantifies the "coherent terrain walls off the town ring" risk.
 */
function measureSpiral(f: Fields, passThreshold: number, trials: number) {
  const { seen, pack } = reachableFromGlade(f, passThreshold);
  let found = 0, reachable = 0;
  for (let i = 0; i < trials; i++) {
    const bearing = Math.random() * Math.PI * 2;
    const distance = 24 + Math.random() * 40;
    const tx0 = Math.round(Math.cos(bearing) * distance);
    const tz0 = Math.round(Math.sin(bearing) * distance);
    let picked: { tx: number; tz: number } | null = null;
    for (let radius = 0; radius < 24 && !picked; radius++) {
      for (let dx = -radius; dx <= radius && !picked; dx++) {
        for (let dz = -radius; dz <= radius && !picked; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== radius) continue;
          const cx = tx0 + dx, cz = tz0 + dz;
          const t = naturalTile(f, cx, cz, passThreshold);
          if (COMFORTABLE.has(t.biome)) picked = { tx: cx, tz: cz };
        }
      }
    }
    if (!picked) continue; // spiral failed -> falls back to {6,6} (reachable)
    found++;
    if (seen.has(pack(picked.tx, picked.tz))) reachable++;
  }
  console.log(`spiral pickTownTile: ${found}/${trials} found land, ${reachable}/${found} reachable from glade (${found ? ((reachable / found) * 100).toFixed(1) : 0}%)`);
}

function zoomMap(f: Fields, passThreshold: number, half: number) {
  const CHAR: Record<string, string> = { water: "~", beach: ".", plains: "p", forest: "F", desert: "d", snow: "S", mountain: "M", marsh: "m", obsidian: "O", ember: "E", frost: "C" };
  let out = "";
  for (let tz = -half; tz <= half; tz++) {
    for (let tx = -half; tx <= half; tx++) {
      const t = naturalTile(f, tx, tz, passThreshold);
      const cx = (tx + 0.5) * TILE, cz = (tz + 0.5) * TILE;
      if (t.biome === "water" && t.solid === false) { out += "w"; continue; } // ford
      out += t.biome === "mountain" && t.pass ? "+" : CHAR[t.biome] ?? "?";
    }
    out += "\n";
  }
  console.log(out);
}

function run(name: string, freqs: FieldFreqs, passThreshold: number) {
  const f = makeFields(freqs);
  console.log(`\n########## ${name} (pass>${passThreshold}) ##########`);
  // Town reachability: 8 trials (random candidate pick varies only in choice).
  let okTrials = 0;
  for (let i = 0; i < 8; i++) {
    const r = pickTown(f, passThreshold);
    if (r.tile) okTrials++;
    if (i === 0) console.log(`trial 0: reached=${r.reached} tiles, candidates=${r.candidates}, picked=${JSON.stringify(r.tile)}`);
  }
  console.log(`town-placement success: ${okTrials}/8 trials`);
  measureSpiral(f, passThreshold, 200);
  zoomMap(f, passThreshold, 55);
}

const B = { h: 0.0006, hd: 0.28, m: 0.0007, md: 0.2, t: 0.0005, td: 0.18, c: 0.0035, cd: 0.22, p: 0.0011, pd: 0.2 };
run("B pass .48", B, 0.48);
run("B pass .44", B, 0.44);
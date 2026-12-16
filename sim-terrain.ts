/**
 * TEMPORARY B1 tuning harness (delete before commit).
 * Parameterized replica of src/engine/systems/noise.ts + biomes.ts so candidate
 * frequencies can be compared without editing the engine. Run:
 *   node_modules/.bin/tsc -p tsconfig.sim.json && node /tmp/simout/simTerrain.js
 */
import SimplexNoise from "simplex-noise";

const WORLD_SEED = "obsidian-path-world";
const TILE = 64;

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
  const RIVER_WARP_AMP = 200;
  const RIVER_WARP_FREQ = 0.0008;

  return {
    height: (x: number, z: number) => fbm(heightNoise, x, z, freqs.h, freqs.hd),
    moisture: (x: number, z: number) => fbm(moistureNoise, x + 913, z - 457, freqs.m, freqs.md),
    temp: (x: number, z: number) => fbm(tempNoise, x - 611, z + 289, freqs.t, freqs.td),
    corruption: (x: number, z: number) => fbm(corruptionNoise, x + 377, z + 811, freqs.c, freqs.cd),
    riverChannel: (x: number, z: number) => {
      const wx = x + RIVER_WARP_AMP * riverWarpNoise.noise2D((x + 91) * RIVER_WARP_FREQ, (z - 33) * RIVER_WARP_FREQ);
      const wz = z + RIVER_WARP_AMP * riverWarpNoise.noise2D((x - 57) * RIVER_WARP_FREQ, (z + 71) * RIVER_WARP_FREQ);
      return Math.abs(riverNoise.noise2D(wx * RIVER_FREQ, wz * RIVER_FREQ));
    },
    ford: (x: number, z: number) => fbm(fordNoise, x - 733, z + 419, 0.008, 0.18),
    pass: (x: number, z: number) => fbm(passNoise, x + 197, z - 631, freqs.p, freqs.pd),
  };
}

interface FieldFreqs { h: number; hd: number; m: number; md: number; t: number; td: number; c: number; cd: number; p: number; pd: number }

const VEIL_THRESHOLD = 0.52;
const RIVER_DEEP = 0.013;
const RIVER_SHALLOW = 0.034;
const FORD_THRESHOLD = 0.42;

function biomeFor(f: ReturnType<typeof makeFields>, tx: number, tz: number): { biome: string; pass: boolean; river: boolean } {
  const cx = (tx + 0.5) * TILE;
  const cz = (tz + 0.5) * TILE;
  const height = f.height(cx, cz);
  const moisture = f.moisture(cx, cz);
  const temp = f.temp(cx, cz);
  const corruption = f.corruption(cx, cz);
  if (corruption > VEIL_THRESHOLD) {
    if (height > 0.25) return { biome: "ember", pass: false, river: false };
    if (height < -0.25) return { biome: "frost", pass: false, river: false };
    return { biome: "obsidian", pass: false, river: false };
  }
  const channel = f.riverChannel(cx, cz);
  if (channel < RIVER_SHALLOW) return { biome: "water", pass: false, river: true };
  if (height > 0.6) {
    return { biome: "mountain", pass: f.pass(cx, cz) > PASS_THRESHOLD, river: false };
  }
  if (height < -0.4) return { biome: "water", pass: false, river: false };
  if (height < -0.32) return { biome: temp < -0.4 ? "snow" : "beach", pass: false, river: false };
  if (temp < -0.45) return { biome: "snow", pass: false, river: false };
  if (temp > 0.42 && moisture < -0.1) return { biome: "desert", pass: false, river: false };
  if (moisture > 0.35 && height < 0.08) return { biome: "marsh", pass: false, river: false };
  if (moisture > 0.18) return { biome: "forest", pass: false, river: false };
  return { biome: "plains", pass: false, river: false };
}

let PASS_THRESHOLD = 0.37;

const CHAR: Record<string, string> = {
  water: "~", beach: ".", plains: "p", forest: "F", desert: "d",
  snow: "S", mountain: "M", marsh: "m", obsidian: "O", ember: "E", frost: "C",
};

function analyze(name: string, freqs: FieldFreqs, passThreshold: number) {
  PASS_THRESHOLD = passThreshold;
  const f = makeFields(freqs);
  const X0 = -70, X1 = 70, Z0 = -45, Z1 = 45;
  const W = X1 - X0 + 1, H = Z1 - Z0 + 1;
  const grid: { biome: string; pass: boolean; river: boolean; height: number }[] = [];
  const counts: Record<string, number> = {};
  let transitions = 0, pairs = 0;
  let riverTiles = 0, passInMountain = 0, mountains = 0;
  // ocean ring histogram (heights below -0.4)
  const rings = [0, 0, 0, 0]; // [-0.46, -0.54, -0.68, below]
  let waterTotal = 0;

  for (let tz = Z0; tz <= Z1; tz++) {
    for (let tx = X0; tx <= X1; tx++) {
      const cx = (tx + 0.5) * TILE, cz = (tz + 0.5) * TILE;
      const r = biomeFor(f, tx, tz);
      const height = f.height(cx, cz);
      grid.push({ ...r, height });
      counts[r.biome] = (counts[r.biome] ?? 0) + 1;
      if (r.river) riverTiles++;
      if (r.biome === "mountain") { mountains++; if (r.pass) passInMountain++; }
      if (height < -0.4 && !r.river) {
        waterTotal++;
        if (height >= -0.46) rings[0]++;
        else if (height >= -0.54) rings[1]++;
        else if (height >= -0.68) rings[2]++;
        else rings[3]++;
      }
    }
  }
  // transitions
  for (let tz = Z0; tz <= Z1; tz++) {
    for (let tx = X0; tx <= X1; tx++) {
      const i = (tz - Z0) * W + (tx - X0);
      if (tx + 1 <= X1) { pairs++; if (grid[i].biome !== grid[i + 1].biome) transitions++; }
      if (tz + 1 <= Z1) { pairs++; if (grid[i].biome !== grid[i + W].biome) transitions++; }
    }
  }
  // connected component sizes (4-way, biome equality)
  const seen = new Uint8Array(W * H);
  const sizes: Record<string, number[]> = {};
  const stack: number[] = [];
  for (let i = 0; i < W * H; i++) {
    if (seen[i]) continue;
    seen[i] = 1; stack.length = 0; stack.push(i);
    const b = grid[i].biome;
    let size = 0;
    while (stack.length) {
      const k = stack.pop()!;
      size++;
      const kx = k % W, kz = (k - kx) / W;
      if (kx + 1 < W && !seen[k + 1] && grid[k + 1].biome === b) { seen[k + 1] = 1; stack.push(k + 1); }
      if (kx - 1 >= 0 && !seen[k - 1] && grid[k - 1].biome === b) { seen[k - 1] = 1; stack.push(k - 1); }
      if (kz + 1 < H && !seen[k + W] && grid[k + W].biome === b) { seen[k + W] = 1; stack.push(k + W); }
      if (kz - 1 >= 0 && !seen[k - W] && grid[k - W].biome === b) { seen[k - W] = 1; stack.push(k - W); }
    }
    (sizes[b] ??= []).push(size);
  }
  const total = W * H;
  console.log(`\n=== ${name} (pass>${passThreshold}) ===`);
  const pct = (n: number) => ((n / total) * 100).toFixed(1) + "%";
  console.log("biomes:", Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${pct(v)}`).join(" "));
  console.log(`transition rate: ${pct(transitions)} of adjacent pairs differ (confetti metric, lower=better)`);
  console.log(`rivers: ${pct(riverTiles)}  mountains: ${mountains}  passes-in-mountains: ${((passInMountain / Math.max(1, mountains)) * 100).toFixed(1)}%`);
  if (waterTotal > 0) {
    console.log(`ocean rings (of ${waterTotal} ocean tiles): shore:${pct(rings[0])} mid1:${pct(rings[1])} mid2:${pct(rings[2])} deep:${pct(rings[3])}`);
  }
  for (const b of ["plains", "forest", "mountain", "water"]) {
    const s = (sizes[b] ?? []).slice().sort((a, c) => c - a);
    const mean = s.length ? Math.round(s.reduce((a, c) => a + c, 0) / s.length) : 0;
    console.log(`  ${b}: ${s.length} components, mean size ${mean}, largest ${s[0] ?? 0}`);
  }
  // ASCII map (downsample 2x for display)
  let out = "";
  for (let tz = Z0; tz <= Z1; tz += 2) {
    for (let tx = X0; tx <= X1; tx += 2) {
      const i = (tz - Z0) * W + (tx - X0);
      const g = grid[i];
      out += g.river ? "r" : g.biome === "mountain" && g.pass ? "+" : CHAR[g.biome] ?? "?";
    }
    out += "\n";
  }
  console.log(out);
}

// A: current (confetti baseline)
analyze("A current", { h: 0.018, hd: 0.28, m: 0.012, md: 0.2, t: 0.01, td: 0.18, c: 0.03, cd: 0.15, p: 0.006, pd: 0.2 }, 0.37);
// B: proposed continental scale
analyze("B proposed", { h: 0.0006, hd: 0.28, m: 0.0007, md: 0.2, t: 0.0005, td: 0.18, c: 0.0035, cd: 0.22, p: 0.0011, pd: 0.2 }, 0.48);
// C: slightly larger features
analyze("C bigger", { h: 0.0004, hd: 0.26, m: 0.0006, md: 0.2, t: 0.00045, td: 0.18, c: 0.003, cd: 0.2, p: 0.0009, pd: 0.2 }, 0.48);
// D: mid option
analyze("D mid", { h: 0.0009, hd: 0.3, m: 0.0009, md: 0.2, t: 0.0006, td: 0.18, c: 0.004, cd: 0.25, p: 0.0013, pd: 0.2 }, 0.48);
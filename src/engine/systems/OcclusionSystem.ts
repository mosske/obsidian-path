/**
 * Light occlusion by world geometry (Lighting Phase C).
 *
 * Phaser's Light2D pipeline has NO native shadow/occlusion support (verified
 * against the bundled types — the only "shadow" there is an unrelated post-FX
 * pipeline), so wall/door light-blocking is built here as a pure-math system:
 *
 *  1. **SolidityProvider** — the pluggable contract for "what blocks light".
 *     The world today is open terrain (nothing solid), so the default provider
 *     occludes nothing. When towns/interiors/dungeons arrive, their geometry
 *     implements this interface and occlusion starts working with zero changes
 *     here: walls report `isSolid`, open doorways report `false` (light passes
 *     through open doors, blocked when closed — the door owns that state).
 *
 *  2. **DDA raycasting** — grid traversal (Amanatides & Woo) from a light
 *     position outward to its radius, stopping at the first solid tile.
 *
 *  3. **Visibility polygons** — rays cast in both directions from each sampled
 *     angle give the exact lit silhouette; the polygon is the outline a future
 *     shadow-mask renderer would erase from a darkness overlay (Phase D hook).
 *
 *  4. **Coarse occlusion fraction** — the fraction of the light's perimeter
 *     still visible, used today to scale light intensity (a torch behind a
 *     wall reads dimmer) until per-pixel shadow masks land.
 *
 * Deliberately Phaser-free: pure math over a provider interface, so it is
 * unit-testable and reusable by any future renderer layer (minimap line-of-
 * sight, guard vision cones, etc.).
 */

/** How the world reports light-blocking geometry. Distances/positions in px. */
export interface SolidityProvider {
  /** Tile edge length in px (the grid cell size). */
  readonly tileSize: number;
  /** True when the world point (x, y) blocks light (wall, closed door, rock). */
  isSolid(x: number, y: number): boolean;
}

/**
 * Default provider: the open world. Nothing is solid, so every ray runs to
 * full radius and every light is fully visible — correct for today's terrain,
 * and the seam towns/interiors will plug into.
 */
export const OPEN_WORLD: SolidityProvider = {
  tileSize: 64,
  isSolid: () => false,
};

/** One computed light-occlusion result, in world space. */
export interface VisibilityResult {
  /** Light origin (world px). */
  x: number;
  y: number;
  /** Light reach in px. */
  radius: number;
  /**
   * Visibility polygon: world-space points tracing the lit silhouette, in
   * angle order. Empty when no ray was blocked (the light sees a full circle).
   */
  polygon: Array<{ x: number; y: number }>;
  /**
   * 0..1 fraction of the light's perimeter that is unoccluded. 1 = fully
   * visible; 0 = fully walled in. Scales light intensity today; a future
   * shadow-mask pass will use the polygon itself.
   */
  visibleFraction: number;
}

/** Ray endpoints collected while building one visibility polygon. */
interface RayEnd {
  angle: number;
  x: number;
  y: number;
}

/** Rays per full turn for polygon construction (24 = 15° resolution). */
const POLYGON_RAYS = 24;

/** Perimeter samples for the coarse visibility fraction (16 = 22.5° steps). */
const FRACTION_SAMPLES = 16;

/** Rays cast per angle (out + back) so silhouettes behind the light are kept. */
const RAY_STEP = Math.PI / POLYGON_RAYS;

/**
 * Occlusion engine. Stateless math + a small per-light cache so repeated
 * frames with a stationary light cost nothing. Create once per scene and
 * share with the LightSourceRegistry via `intensityScale()`.
 */
export class OcclusionSystem {
  private readonly provider: SolidityProvider;

  /** Per-light visibility cache, invalidated on move/resize/detach. */
  private readonly cache = new Map<
    string,
    { x: number; y: number; radius: number; result: VisibilityResult }
  >();

  constructor(provider: SolidityProvider = OPEN_WORLD) {
    this.provider = provider;
  }

  /** Swap the world geometry (e.g. entering an interior with wall data). */
  setProvider(provider: SolidityProvider): void {
    // Geometry changed: every cached result is suspect.
    this.cache.clear();
  }

  /** Drop one light's cache entry (call when a source detaches). */
  invalidate(key: string): void {
    this.cache.delete(key);
  }

  /** Drop every cached result (run reset / scene teardown). */
  clear(): void {
    this.cache.clear();
  }

  /**
   * Compute (or reuse) the visibility of one light. `key` identifies the
   * source for caching; `follows`-style lights should pass their CURRENT
   * position each frame — the cache only recomputes when it actually moved
   * (> 4px) or the radius changed.
   */
  compute(key: string, x: number, y: number, radius: number): VisibilityResult {
    const cached = this.cache.get(key);
    if (
      cached &&
      Math.abs(cached.x - x) < 4 &&
      Math.abs(cached.y - y) < 4 &&
      Math.abs(cached.radius - radius) < 0.5
    ) {
      return cached.result;
    }

    const result = this.computeUncached(x, y, radius);
    this.cache.set(key, { x, y, radius, result });
    return result;
  }

  /**
   * Intensity multiplier for a light, 0..1 — feed into the registry so an
   * occluded source reads dimmer. Fully visible (or open world) = 1.
   */
  intensityScale(key: string, x: number, y: number, radius: number): number {
    return this.compute(key, x, y, radius).visibleFraction;
  }

  /** Pure-math visibility computation (no cache). */
  private computeUncached(x: number, y: number, radius: number): VisibilityResult {
    const polygon = this.visibilityPolygon(x, y, radius);
    const visibleFraction = this.visibleFraction(x, y, radius);
    return { x, y, radius, polygon, visibleFraction };
  }

  /**
   * Visibility polygon: for each of POLYGON_RAYS angles, cast a ray outward
   * AND backward (two rays per angle) so walls behind the light still shape
   * the silhouette; endpoints are sorted by angle into a closed outline.
   */
  private visibilityPolygon(x: number, y: number, radius: number): Array<{ x: number; y: number }> {
    const ends: RayEnd[] = [];
    for (let i = 0; i < POLYGON_RAYS; i++) {
      const a = i * RAY_STEP;
      ends.push(this.rayEnd(x, y, a, radius));
      ends.push(this.rayEnd(x, y, a + Math.PI, radius));
    }
    ends.sort((p, q) => p.angle - q.angle);

    // Nothing blocked: the lit area is the full circle; an empty polygon is
    // the "unoccluded" signal (callers test `polygon.length === 0`).
    const blocked = ends.some((e) => {
      const dx = e.x - x;
      const dy = e.y - y;
      return Math.hypot(dx, dy) < radius - 1;
    });
    return blocked ? ends.map((e) => ({ x: e.x, y: e.y })) : [];
  }

  /**
   * DDA grid raycast (Amanatides & Woo): step tile-by-tile from (x, y) along
   * `angle` until a solid tile is hit or `maxDist` is covered. Returns the
   * endpoint — the hit point (pulled slightly inside the tile) or the full
   * reach when unobstructed.
   */
  private rayEnd(x: number, y: number, angle: number, maxDist: number): RayEnd {
    const ts = this.provider.tileSize;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);

    let tx = Math.floor(x / ts);
    let ty = Math.floor(y / ts);
    const stepX = cos > 0 ? 1 : cos < 0 ? -1 : 0;
    const stepY = sin > 0 ? 1 : sin < 0 ? -1 : 0;

    // Parametric distance to the next grid boundary on each axis.
    const invCos = cos !== 0 ? 1 / cos : Infinity;
    const invSin = sin !== 0 ? 1 / sin : Infinity;
    const nextX = stepX > 0 ? (tx + 1) * ts : tx * ts;
    const nextY = stepY > 0 ? (ty + 1) * ts : ty * ts;
    let tMaxX = stepX !== 0 ? (nextX - x) * invCos : Infinity;
    let tMaxY = stepY !== 0 ? (nextY - y) * invSin : Infinity;
    const tDeltaX = stepX !== 0 ? ts * Math.abs(invCos) : Infinity;
    const tDeltaY = stepY !== 0 ? ts * Math.abs(invSin) : Infinity;

    let dist = 0;
    // Guard: a pathological provider could loop forever; cap at maxDist + one tile.
    const limit = maxDist + ts;
    while (dist <= limit) {
      if (dist > maxDist) break;
      if (tMaxX < tMaxY) {
        dist = tMaxX;
        tMaxX += tDeltaX;
        tx += stepX;
      } else {
        dist = tMaxY;
        tMaxY += tDeltaY;
        ty += stepY;
      }
      if (dist > maxDist) break;
      if (this.provider.isSolid(tx * ts + ts / 2, ty * ts + ts / 2)) {
        // Pull the endpoint just inside the blocking tile so the silhouette
        // reads as "light stops at the wall face", not inside it.
        const back = Math.min(dist, maxDist) - 1;
        return { angle, x: x + cos * back, y: y + sin * back };
      }
    }
    return { angle, x: x + cos * maxDist, y: y + sin * maxDist };
  }

  /**
   * Coarse occlusion: sample the light's perimeter at FRACTION_SAMPLES angles
   * and count how many samples are reachable without crossing a solid tile.
   * Cheap (16 rays) and good enough to modulate intensity; the polygon above
   * is the precise geometry for the future shadow-mask pass.
   */
  private visibleFraction(x: number, y: number, radius: number): number {
    let visible = 0;
    for (let i = 0; i < FRACTION_SAMPLES; i++) {
      const a = (i / FRACTION_SAMPLES) * Math.PI * 2;
      const end = this.rayEnd(x, y, a, radius);
      const dx = end.x - x;
      const dy = end.y - y;
      if (Math.hypot(dx, dy) >= radius - 1) visible++;
    }
    return visible / FRACTION_SAMPLES;
  }
}
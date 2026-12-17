import * as Phaser from "phaser";
import {
  type Site,
  type SiteObject,
  tileToWorld,
  worldToTile,
  inRect,
  buildSiteSoliditySet,
} from "./sites";
import { TILE } from "../systems/terrain";
import {
  type BuildingSpec,
  type FurnitureItem,
  type WallStyle,
  type RoofStyle,
  doorTile,
  buildingAllTiles,
} from "./buildings";
import { hashString } from "./settlements";
import { bakeNpcTexture, npcTextureKey, type NpcKind } from "../assets/npcSprites";
import type { CombatSystem } from "../combat/combatSystem";
import type { LightSourceRegistry } from "../systems/LightSourceRegistry";
import type { LightingSystem } from "../systems/LightingSystem";
import type { Enemy } from "../entities/enemy";
import { getQuestSystem, QUEST_UPDATE_EVENT } from "../gameState/quests";

/**
 * Sites manager (overhaul M3, §2g) — turns the pure-data Site list from
 * sites.ts into the living world: painted ground overrides, pixel-art props
 * (houses, well, fence, portal, signs), practice dummies spawned through the
 * CombatSystem, NPC labels + tap-to-interact zones, and the safe-zone /
 * biome queries the rest of the engine consults every frame.
 *
 * Deliberately thin seams for the future milestones:
 *  - `biomeAtTile` / `biomeAt` feed the terrain override + CombatSystem so a
 *    town reads as built ground everywhere (render, encounters, harshness).
 *  - `isSafe` suppresses natural encounters inside sites.
 *  - NPC taps dispatch the decoupled `obsidian-interact` window event
 *    (same pattern as the inventory toggle / rest / save events) — the React
 *    shop + quest dialogs subscribe in M3b without the engine importing them.
 *  - Stepping on the portal fires `onPortalStep`; the scene owns the travel.
 *
 * Objects are decorative in M3a: the world has no collision yet (the
 * occlusion system's OPEN_WORLD default), so heroes walk through props.
 * Solidity arrives with the interiors milestone.
 */

/** Payload of the `obsidian-interact` window event (NPC taps). */
export interface SiteInteractPayload {
  /** NPC flavor — the React side routes to the matching dialog. */
  kind: "vendor" | "questGiver" | "trainer";
  /** Stable id from the SiteObject (e.g. "vendor", "quest:starter"). */
  id: string;
  /** Display name (e.g. "Bram the peddler"). */
  name: string;
}

/** Options handed to the manager at construction (all scene-wired). */
export interface SiteManagerOptions {
  /** Combat system — practice dummies spawn through it (passive flavor). */
  combat: CombatSystem;
  /** Point-light registry — the portal's glow is a registered light. */
  pointLights: LightSourceRegistry;
  /** Lighting system — props route through the Light2D pipeline via lightify. */
  lighting: LightingSystem;
  /** Fired when the hero steps onto the portal tile (scene travels them). */
  onPortalStep?: () => void;
  /** Optional occlusion-cache invalidation when a site light detaches. */
  invalidateLight?: (key: string) => void;
}

/** A world-space label with proximity fade (sign text, NPC names, portal). */
interface FadedLabel {
  text: Phaser.GameObjects.Text;
  x: number;
  y: number;
  /**
   * While `scene.time.now < pinUntil`, the label stays fully visible
   * regardless of hero distance — set by a sign's tap zone so the sign
   * visibly answers a click/tap (playtest fix).
   */
  pinUntil?: number;
}

/** Stable light key for the tutorial portal. */
const PORTAL_LIGHT_KEY = "site:portal";

/** Distance (px) at which proximity labels fade fully in. */
const LABEL_RADIUS = 176;

/** How long a tapped sign pins its hint text fully visible (ms). */
const SIGN_PIN_MS = 2400;

/** Wall-band palettes per wall style (top-down wall ring, B3b). */
const WALL_PAL: Record<WallStyle, { base: number; shade: number; joint: number; frame: number }> = {
  plaster: { base: 0xd9cbae, shade: 0xbfae8c, joint: 0x8a7a5c, frame: 0x6b4a2f },
  stone: { base: 0x948d80, shade: 0x7d766a, joint: 0x5c574f, frame: 0x6f6a60 },
  timber: { base: 0x8a6844, shade: 0x6f5236, joint: 0x4f3b26, frame: 0x54402a },
};

/** Roof palettes per roof style (base = lit slope, shade = dark slope). */
const ROOF_PAL: Record<RoofStyle, { base: number; shade: number; dark: number; light: number }> = {
  thatch: { base: 0xb8963e, shade: 0x9a7c30, dark: 0x6f5820, light: 0xd8ba60 },
  tile: { base: 0xa8503a, shade: 0x8a3e2c, dark: 0x5f2a1c, light: 0xc97050 },
  shingle: { base: 0x75644e, shade: 0x5c4e3e, dark: 0x443828, light: 0x93816a },
  slate: { base: 0x556676, shade: 0x42525f, dark: 0x2f3d48, light: 0x71859a },
};

export class SiteManager {
  private readonly scene: Phaser.Scene;
  private readonly opts: SiteManagerOptions;

  /** The active site list (rebuilt wholesale when a save restores another town). */
  private sites: Site[];

  /** Every display object created for the current sites (destroyed on rebuild). */
  private readonly objects: Phaser.GameObjects.GameObject[] = [];
  /** Proximity-faded labels (signs, NPC names, portal caption). */
  private readonly labels: FadedLabel[] = [];
  /** Interactive NPC zones (tapped -> `obsidian-interact`). */
  private readonly interactives: Phaser.GameObjects.GameObject[] = [];
  /** Spawned practice dummies (removed via CombatSystem.remove on rebuild). */
  private dummies: Enemy[] = [];

  /** The quest-giver's bobbing "!" beacons (hidden while a quest is held). */
  private questBangs: Phaser.GameObjects.Text[] = [];

  /**
   * Pure site-solidity map (Milestone 6): tile keys of the structures that
   * block movement (fences, house walls, wells, inns, stables, orchard trees).
   * Rebuilt with every site list and read by the scene's solidity query
   * through `isSolidTile`.
   */
  private solidTiles: Set<string> = new Set();

  /**
   * O(1) farm-ring ground map (Part B §2i B2): `"tx,tz"` -> forced ground
   * biome key ("corn" / "pasture") for the settlement farmland stamped just
   * OUTSIDE the site rects. Rebuilt with every site list; read by
   * `biomeAtTile` so terrain, the minimap, and the solidity query all agree
   * tile-by-tile (roads paint over fields through the same seam).
   */
  private groundTiles: Map<string, string> = new Map();

  /**
   * Enterable multi-tile buildings (Part B §2i B3b): each carries its wall
   * layer and roof layer as separate Graphics so the roof-cutaway can lift
   * the roof (alpha 0) and fade the walls (alpha ~0.45) while the hero is
   * inside, revealing the furnished interior drawn underneath.
   */
  private buildings: {
    spec: BuildingSpec;
    walls: Phaser.GameObjects.Graphics;
    roof: Phaser.GameObjects.Graphics;
    inside: boolean;
  }[] = [];
  /** O(1) footprint-tile -> building index lookup for the cutaway test. */
  private buildingByTile: Map<string, number> = new Map();
  /** Point-light keys attached by buildings (hearth fires) — detached on teardown. */
  private lightKeys: string[] = [];

  /** Portal object data (first portal found; M3 has exactly one). */
  private portal: { tx: number; tz: number; x: number; y: number } | null = null;
  /** Re-trigger guard: true while the hero stands on the portal tile. */
  private _portalArmed = true;

  /** True once build() finished (update() stays a no-op until then). */
  private _ready = false;

  constructor(scene: Phaser.Scene, sites: Site[], opts: SiteManagerOptions) {
    this.scene = scene;
    this.sites = sites;
    this.opts = opts;
    // Quest beacons follow the quest slot: the elder's "!" hides the moment a
    // quest is accepted and returns when the slot clears (New Game / load).
    window.addEventListener(QUEST_UPDATE_EVENT, this.onQuestUpdate);
  }

  /** Sync every quest-giver beacon with the current quest journal state. */
  private onQuestUpdate = (): void => {
    // Hide the "!" while the journal holds any live (tracked) quest — the
    // elder has nothing new to push. Completed-only journals re-show it so
    // the giver can offer a follow-up / thank-you (Part A, §2i A4).
    const held = getQuestSystem().hasTracked();
    for (const bang of this.questBangs) bang.setVisible(!held);
  };

  // --- Queries the engine consults (terrain / combat / scene) ----------------

  /**
   * Ground-biome override for a tile index: the forced biome of whichever
   * site contains it, else the farm-ring ground stamp (cornfield / pasture
   * just outside a settlement's walls), or null when the tile is pure
   * wilderness (terrain falls back to the noise biome). Wired into the
   * solidity query's `siteBiome` hook — terrain, minimap, and collision all
   * read this one seam, so fields render and block consistently.
   */
  public biomeAtTile(ix: number, iz: number): string | null {
    for (const s of this.sites) {
      if (ix >= s.rect.tx0 && ix <= s.rect.tx1 && iz >= s.rect.tz0 && iz <= s.rect.tz1) {
        return s.biome;
      }
    }
    // Farm rings sit outside every rect, so the map lookup never shadows a
    // site biome — O(1) via the rebuilt string-keyed map.
    return this.groundTiles.get(`${ix},${iz}`) ?? null;
  }

  /** Site-aware biome for a world position (null = wilderness noise). */
  public biomeAt(x: number, y: number): string | null {
    const { tx, tz } = worldToTile(x, y);
    return this.biomeAtTile(tx, tz);
  }

  /** True when the world position sits inside any safe site (no encounters). */
  public isSafe(x: number, y: number): boolean {
    for (const s of this.sites) {
      if (s.safe && inRect(s.rect, x, y)) return true;
    }
    return false;
  }

  /** The site containing a world position, or null (wilderness). */
  public siteAt(x: number, y: number): Site | null {
    for (const s of this.sites) {
      if (inRect(s.rect, x, y)) return s;
    }
    return null;
  }

  /**
   * Respawn anchor for a death inside a site: the tutorial glade re-seats the
   * hero at its center; any other site re-seats them just inside ITS OWN south
   * gate (Part B §2i B2 — dying in a far city re-seats you at that city's
   * gate, not back at the home town). Null for wilderness deaths (the scene
   * falls back to its legacy scatter).
   */
  public respawnAnchor(x: number, y: number): { x: number; y: number } | null {
    for (const s of this.sites) {
      if (!inRect(s.rect, x, y)) continue;
      if (s.kind === "tutorial") return tileToWorld(0, 0);
      return this.siteGateAnchor(s);
    }
    return null;
  }

  /**
   * Spawn point just inside a site's south gate — the gate gap for walled
   * sites, the open south edge for hamlets and villages.
   */
  private siteGateAnchor(s: Site): { x: number; y: number } {
    const cx = Math.round((s.rect.tx0 + s.rect.tx1) / 2);
    return tileToWorld(cx, s.rect.tz1 - 1);
  }

  /**
   * Spawn point just inside the HOME town's south gate — the portal's arrival
   * point and the minimap's town marker. Settlements are kind "town" too, so
   * the home town is preferred by id ("town"), with the first town-kind site
   * as the fallback. Null when no town site exists.
   */
  public townSpawnAnchor(): { x: number; y: number } | null {
    let fallback: Site | null = null;
    for (const s of this.sites) {
      if (s.kind !== "town") continue;
      if (s.id === "town") return this.siteGateAnchor(s);
      if (!fallback) fallback = s;
    }
    return fallback ? this.siteGateAnchor(fallback) : null;
  }

  /**
   * Tile of the active portal (the tutorial yard's gate to the first town),
   * or null when no site carries one. The minimap shows a violet portal
   * marker while the hero is near it, so the way out always reads.
   */
  public portalTile(): { tx: number; tz: number } | null {
    return this.portal ? { tx: this.portal.tx, tz: this.portal.tz } : null;
  }

  /** True when the given object is one of the NPC interact zones. */
  public isInteractive(obj: Phaser.GameObjects.GameObject): boolean {
    return this.interactives.indexOf(obj) !== -1;
  }

  /**
   * True when a movement-blocking structure (fence / house wall / well) stands
   * on tile (tx, tz). Milestone 6's solidity query reads this through the
   * scene-wired `siteSolid` hook; the set is rebuilt on every site rebuild.
   */
  public isSolidTile(tx: number, tz: number): boolean {
    return this.solidTiles.has(`${tx},${tz}`);
  }

  // --- Build / rebuild ---------------------------------------------------------

  /**
   * Paint the world for the current site list: props, labels, portal light,
   * and the practice dummies (spawned through CombatSystem so they join the
   * turn loop, the lighting pipeline, and the reap pass like any enemy).
   */
  public async build(): Promise<void> {
    this._ready = false;
    // Rebuild the structure-solidity map with the current site list (M6):
    // fences, house walls, wells, and the settlement fabric's solid buildings
    // (inns, stable barns, orchard trees) block movement; the portal and NPC
    // zones stay walkable so travel + interactions keep working.
    this.solidTiles = buildSiteSoliditySet(this.sites);
    // Rebuild the O(1) farm-ring ground map (B2): cornfields / pastures just
    // outside the settlement rects, read by biomeAtTile.
    this.groundTiles.clear();
    for (const site of this.sites) {
      for (const g of site.grounds ?? []) {
        this.groundTiles.set(`${g.tx},${g.tz}`, g.ground);
      }
    }
    // Reset the enterable-building layers (rebuild swaps the whole world).
    this.buildings.length = 0;
    this.buildingByTile.clear();
    const dummySpots: { x: number; y: number }[] = [];

    // Tutorial ground enforcement (playtest fix): the portal, the trainer,
    // and every practice dummy must stand on walkable ground — never on a
    // structure tile. Site tiles are forced dry by the solidity query's
    // siteBiome seam, so the only blockers left are the yard's own
    // structures; a blocked placement is relocated to the nearest free tile
    // in the yard and logged, so a data slip can never park the portal or a
    // dummy inside a fence again.
    const tutorial = this.sites.find((s) => s.kind === "tutorial");
    if (tutorial) this.enforceTutorialPlacement(tutorial);

    try {
      for (const site of this.sites) {
        // Per-site isolation (playtest fix): one site's builder throwing used
        // to abort every later site AND the dummy spawn loop below — the
        // tutorial's dummies never appeared while the already-drawn props
        // (signs, portal) stayed as orphans. Each site now builds or logs
        // independently.
        try {
          for (const obj of site.objects) {
            const { x, y } = tileToWorld(obj.tx, obj.tz);
            switch (obj.kind) {
              case "sign":
                this.buildSign(x, y, obj.text ?? "");
                break;
              case "dummy":
                dummySpots.push({ x, y });
                break;
              case "portal":
                this.buildPortal(x, y, obj);
                break;
              case "house":
                // Enterable multi-tile house/hut when it carries a spec (B3b);
                // legacy single-tile facade otherwise.
                if (obj.b) this.buildBuilding(obj);
                else this.buildHouse(x, y);
                break;
              case "well":
                this.buildWell(x, y);
                break;
              case "fence":
                this.buildFence(x, y);
                break;
              // --- Settlement fabric (Part B §2i B2) -------------------------------
              case "inn":
                if (obj.b) this.buildBuilding(obj);
                else this.buildInn(x, y, obj);
                break;
              case "shop":
                // Enterable shop building (B3b): footprint + furnished interior.
                if (obj.b) this.buildBuilding(obj);
                break;
              case "stable":
                this.buildStable(x, y);
                break;
              case "gatepost":
                this.buildGatepost(x, y, obj);
                break;
              case "orchard":
                this.buildOrchard(x, y);
                break;
              case "livestock":
                this.buildLivestock(x, y, obj);
                break;
              case "vendor":
              case "questGiver":
              case "trainer":
                this.buildNpc(x, y, obj);
                break;
            }
          }
        } catch (err) {
          console.error(`[SiteManager] failed building "${site.kind}" site objects — continuing`, err);
        }
      }

      // Dummies last: they route through combat.onSpawn (lightify + lights).
      // A failed spawn is logged and skipped, never fatal to the rest.
      for (const spot of dummySpots) {
        try {
          const dummy = await this.opts.combat.spawnAt("dummy", spot.x, spot.y);
          if (dummy) this.dummies.push(dummy);
        } catch (err) {
          console.error("[SiteManager] practice dummy spawn failed — continuing", err);
        }
      }
    } finally {
      // The portal trigger + label fades live in update(), gated on _ready —
      // a partial build must still arm them, or the hero would be stranded in
      // the tutorial with a dead portal.
      this._ready = true;
      // Sync fresh beacons with the current quest slot (a restored save may
      // already carry an accepted quest — the "!" should not greet them).
      this.onQuestUpdate();
    }
  }

  /**
   * Tutorial placement enforcement (playtest fix): portal / trainer / dummy
   * tiles that sit on a structure are relocated to the nearest free tile in
   * the yard (ring scan outward from the requested tile). The spawn center
   * (0,0) is the tutorial's respawn anchor — a structure landing on it is
   * flagged loudly (it would seat the hero inside a fence).
   */
  private enforceTutorialPlacement(site: Site): void {
    const rect = site.rect;
    const freeTile = (tx: number, tz: number): { tx: number; tz: number } | null => {
      for (let r = 0; r <= 12; r++) {
        for (let dx = -r; dx <= r; dx++) {
          for (let dz = -r; dz <= r; dz++) {
            if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue; // ring only
            const nx = tx + dx;
            const nz = tz + dz;
            if (nx < rect.tx0 || nx > rect.tx1 || nz < rect.tz0 || nz > rect.tz1) continue;
            if (!this.solidTiles.has(`${nx},${nz}`)) return { tx: nx, tz: nz };
          }
        }
      }
      return null;
    };
    for (const obj of site.objects) {
      if (obj.kind !== "portal" && obj.kind !== "trainer" && obj.kind !== "dummy") continue;
      const key = `${obj.tx},${obj.tz}`;
      if (!this.solidTiles.has(key)) continue;
      const spot = freeTile(obj.tx, obj.tz);
      if (!spot) {
        console.error(`[SiteManager] tutorial ${obj.kind} at ${key} has no free tile in the yard`);
        continue;
      }
      console.warn(
        `[SiteManager] tutorial ${obj.kind} was on blocked tile ${key} — relocated to ${spot.tx},${spot.tz}`,
      );
      obj.tx = spot.tx;
      obj.tz = spot.tz;
    }
    if (this.solidTiles.has("0,0")) {
      console.error("[SiteManager] tutorial spawn center (0,0) is blocked by a structure");
    }
  }

  /**
   * Swap in a whole new site list (a save restore can carry a different town):
   * tear down every prop/label/zone/dummy/light, then rebuild.
   */
  public async rebuild(sites: Site[]): Promise<void> {
    this.teardown();
    this.sites = sites;
    await this.build();
  }

  /** Destroy all display objects, dummies, and the portal light. */
  private teardown(): void {
    this._ready = false;
    for (const d of this.dummies) this.opts.combat.remove(d);
    this.dummies = [];
    for (const o of this.objects) o.destroy();
    this.objects.length = 0;
    this.labels.length = 0;
    this.interactives.length = 0;
    this.questBangs.length = 0;
    this.groundTiles.clear();
    this.buildings.length = 0;
    this.buildingByTile.clear();
    this.portal = null;
    this._portalArmed = true;
    this.opts.pointLights.detach(PORTAL_LIGHT_KEY);
    this.opts.invalidateLight?.(PORTAL_LIGHT_KEY);
    for (const key of this.lightKeys) {
      this.opts.pointLights.detach(key);
      this.opts.invalidateLight?.(key);
    }
    this.lightKeys.length = 0;
  }

  /** Full disposal (scene destroy). */
  public destroy(): void {
    window.removeEventListener(QUEST_UPDATE_EVENT, this.onQuestUpdate);
    this.teardown();
  }

  // --- Per-frame ---------------------------------------------------------------

  /**
   * Proximity labels fade in as the hero approaches; the portal fires its
   * step callback the moment the hero stands on its tile (re-arms once they
   * step off, so a teleport round-trip never double-triggers).
   */
  public update(player: { x: number; y: number }): void {
    if (!this._ready) return;

    for (const l of this.labels) {
      const d = Math.hypot(player.x - l.x, player.y - l.y);
      // A tapped sign stays readable for a beat (pinUntil) even if the hero
      // has stepped away; otherwise proximity alone drives the fade.
      const pinned = l.pinUntil !== undefined && this.scene.time.now < l.pinUntil;
      const target = pinned || d < LABEL_RADIUS ? 1 : 0;
      l.text.setAlpha(l.text.alpha + (target - l.text.alpha) * 0.18);
    }

    // Roof cutaway (B3b): the building the hero stands in lifts its roof and
    // fades its walls, revealing the furnished interior underneath. One map
    // lookup per frame; alpha flips only on enter/exit edges.
    const pTile = worldToTile(player.x, player.y);
    const standingIdx = this.buildingByTile.get(`${pTile.tx},${pTile.tz}`);
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      const inside = standingIdx === i;
      if (inside !== b.inside) {
        b.inside = inside;
        b.roof.setAlpha(inside ? 0 : 1);
        b.walls.setAlpha(inside ? 0.45 : 1);
      }
    }

    const portal = this.portal;
    if (!portal) return;
    const { tx, tz } = worldToTile(player.x, player.y);
    const standing = tx === portal.tx && tz === portal.tz;
    if (standing && this._portalArmed) {
      this._portalArmed = false;
      this.opts.onPortalStep?.();
    } else if (!standing) {
      this._portalArmed = true;
    }
  }

  // --- Prop builders (pixel-art Graphics; chunky 32px-scaled shapes) ------------

  /** Track a created object for teardown. */
  private track<T extends Phaser.GameObjects.GameObject>(obj: T): T {
    this.objects.push(obj);
    return obj;
  }

  /** Route a prop through the Light2D pipeline (no-op on Canvas fallback). */
  private lightify<T extends Phaser.GameObjects.GameObject>(obj: T): T {
    this.opts.lighting.lightify(obj);
    return obj;
  }

  /** Wooden hint sign: post + board; the hint text fades in up close. */
  private buildSign(x: number, y: number, text: string): void {
    const g = this.scene.add.graphics();
    // Post.
    g.fillStyle(0x6b4a2f, 1);
    g.fillRect(x + 28, y + 14, 8, 42);
    // Board with a darker frame.
    g.fillStyle(0x4a3220, 1);
    g.fillRect(x + 6, y - 8, 52, 34);
    g.fillStyle(0x9a7b4f, 1);
    g.fillRect(x + 9, y - 5, 46, 28);
    this.track(this.lightify(g));

    // Hint text below the board, proximity-faded (stays unlit for crispness).
    const t = this.scene.add
      .text(x + 32, y + 34, text, {
        fontFamily: "monospace",
        fontSize: "11px",
        color: "#e7d9c7",
        align: "center",
        backgroundColor: "rgba(10,10,14,0.72)",
        padding: { x: 6, y: 4 },
      })
      .setOrigin(0.5, 0)
      .setDepth(12)
      .setAlpha(0);
    this.track(t);
    this.labels.push({ text: t, x: x + 32, y: y + 40 });

    // Tap zone (playtest fix): signs used to be inert — clicking one did
    // nothing and it read as a broken prop. A tap now pins the hint text
    // fully visible for a couple of seconds (the proximity fade honors the
    // pin), so the sign always answers input. The zone joins `interactives`
    // so the tap is not also spent on a sword swing or a walk step.
    const zone = this.scene.add.zone(x + 32, y + 8, 64, 64).setInteractive();
    zone.on("pointerdown", () => {
      const label = this.labels.find((l) => l.text === t);
      if (label) label.pinUntil = this.scene.time.now + SIGN_PIN_MS;
    });
    this.track(zone);
    this.interactives.push(zone);
  }

  /** The tutorial portal: obsidian pillars + lintel, violet glow, soft light. */
  private buildPortal(x: number, y: number, obj: SiteObject): void {
    const g = this.scene.add.graphics();
    // Pillars + lintel — dark glass, the only obsidian in the natural world.
    g.fillStyle(0x1a1520, 1);
    g.fillRect(x - 26, y - 40, 12, 78);
    g.fillRect(x + 14, y - 40, 12, 78);
    g.fillRect(x - 30, y - 48, 60, 10);
    this.track(this.lightify(g));

    // Inner shimmer — a pulsing violet ellipse between the pillars.
    const glow = this.scene.add.graphics();
    glow.fillStyle(0x8a5cf6, 0.5);
    glow.fillEllipse(x, y + 2, 36, 62);
    this.track(this.lightify(glow));
    this.scene.tweens.add({
      targets: glow,
      alpha: 0.45,
      duration: 900,
      yoyo: true,
      repeat: -1,
      ease: "Sine.easeInOut",
    });

    // Registered point light so the gate reads at night (static position).
    this.opts.pointLights.attach(PORTAL_LIGHT_KEY, {
      x,
      y,
      radius: 150,
      color: 0x8a5cf6,
      intensity: 0.55,
      flicker: { amplitude: 0.12, speed: 2.2 },
    });

    // Caption (proximity-faded like the signs).
    const t = this.scene.add
      .text(x, y - 58, obj.text ?? "Portal", {
        fontFamily: "monospace",
        fontSize: "12px",
        color: "#c9b3f6",
        backgroundColor: "rgba(10,10,14,0.72)",
        padding: { x: 6, y: 3 },
      })
      .setOrigin(0.5, 1)
      .setDepth(12)
      .setAlpha(0);
    this.track(t);
    this.labels.push({ text: t, x, y: y - 50 });

    this.portal = { tx: obj.tx, tz: obj.tz, x, y };
  }

  /** Town house: plaster walls, timber frame, pitched roof, door + windows. */
  private buildHouse(x: number, y: number): void {
    const g = this.scene.add.graphics();
    // Walls.
    g.fillStyle(0xb8a888, 1);
    g.fillRect(x - 42, y - 16, 84, 56);
    // Timber framing (verticals + top beam).
    g.fillStyle(0x6b4a2f, 1);
    g.fillRect(x - 42, y - 16, 8, 56);
    g.fillRect(x - 8, y - 16, 8, 56);
    g.fillRect(x + 34, y - 16, 8, 56);
    g.fillRect(x - 42, y - 16, 84, 6);
    // Pitched roof.
    g.fillStyle(0x8a3b2f, 1);
    g.fillTriangle(x - 52, y - 16, x + 52, y - 16, x, y - 58);
    g.fillStyle(0x5e2a22, 1);
    g.fillRect(x - 52, y - 18, 104, 4);
    // Door + knob.
    g.fillStyle(0x4a3220, 1);
    g.fillRect(x - 10, y + 12, 20, 28);
    g.fillStyle(0xd9b36c, 1);
    g.fillRect(x + 4, y + 24, 3, 3);
    // Two windows.
    g.fillStyle(0x2a3a4a, 1);
    g.fillRect(x - 32, y + 2, 14, 14);
    g.fillRect(x + 18, y + 2, 14, 14);
    this.track(this.lightify(g));
  }

  /** Central well: stone ring, dark water, posts + crossbeam. */
  private buildWell(x: number, y: number): void {
    const g = this.scene.add.graphics();
    // Stone ring + water.
    g.fillStyle(0x7a756a, 1);
    g.fillCircle(x, y + 8, 22);
    g.fillStyle(0x4a463e, 1);
    g.fillCircle(x, y + 8, 16);
    g.fillStyle(0x2a4a5a, 1);
    g.fillCircle(x, y + 8, 12);
    // Posts + crossbeam.
    g.fillStyle(0x6b4a2f, 1);
    g.fillRect(x - 20, y - 30, 6, 38);
    g.fillRect(x + 14, y - 30, 6, 38);
    g.fillRect(x - 24, y - 34, 48, 6);
    this.track(this.lightify(g));
  }

  /** One fence segment: a post plus rails spanning the tile (connects visually). */
  private buildFence(x: number, y: number): void {
    const g = this.scene.add.graphics();
    g.fillStyle(0x6b4a2f, 1);
    g.fillRect(x + 28, y + 10, 8, 40);
    g.fillStyle(0x7d5a3a, 1);
    g.fillRect(x, y + 16, TILE, 6);
    g.fillRect(x, y + 34, TILE, 6);
    this.track(this.lightify(g));
  }

  // --- Settlement fabric builders (Part B §2i B2) ------------------------------
  //
  // The B2 world note: "farms next to and around the towns and cities ...
  // pubs and inns in towns and cities with bar and dining halls ... stables
  // attached." Interiors (bar, dining hall, rooms for rent) arrive with B3 —
  // these are the exteriors that make each settlement legible from the road.

  /**
   * The settlement tavern: two storeys of plaster + timber with a steep
   * mossy-slate roof (deliberately distinct from the plain houses), amber
   * windows (the tavern's warm-light identity), a big plank door with light
   * spilling underneath, and a hanging sign bracket. Name label fades in up
   * close — every tavern is named ("The Gilded Tankard", ...).
   */
  private buildInn(x: number, y: number, obj: SiteObject): void {
    const g = this.scene.add.graphics();
    // Ground floor: stone base + plaster, timber framing.
    g.fillStyle(0x8a8274, 1);
    g.fillRect(x - 46, y + 10, 92, 30); // stone base course
    g.fillStyle(0xb8a888, 1);
    g.fillRect(x - 46, y - 22, 92, 34); // ground-floor plaster
    g.fillStyle(0x6b4a2f, 1);
    g.fillRect(x - 46, y - 22, 7, 72); // corner posts
    g.fillRect(x + 39, y - 22, 7, 72);
    g.fillRect(x - 8, y - 22, 7, 34); // center post
    g.fillRect(x - 46, y + 6, 92, 6); // ground-floor beam
    // Upper storey, slightly jettied (overhangs the ground floor).
    g.fillStyle(0xc4b494, 1);
    g.fillRect(x - 50, y - 52, 100, 32);
    g.fillStyle(0x6b4a2f, 1);
    g.fillRect(x - 50, y - 52, 7, 32);
    g.fillRect(x - 12, y - 52, 7, 32);
    g.fillRect(x + 43, y - 52, 7, 32);
    g.fillRect(x - 50, y - 52, 100, 5);
    // Steep mossy-slate roof — distinct from the houses' red tile.
    g.fillStyle(0x4a5a3a, 1);
    g.fillTriangle(x - 58, y - 52, x + 58, y - 52, x, y - 96);
    g.fillStyle(0x37452c, 1);
    g.fillRect(x - 58, y - 54, 116, 4);
    // Big plank door with warm light spilling underneath.
    g.fillStyle(0x4a3220, 1);
    g.fillRect(x - 12, y + 16, 24, 26);
    g.fillStyle(0xd9a44a, 0.55);
    g.fillRect(x - 12, y + 40, 24, 3);
    // Amber windows (both storeys) — the tavern reads lit from the road.
    g.fillStyle(0xd9a44a, 1);
    g.fillRect(x - 38, y - 14, 14, 13);
    g.fillRect(x + 24, y - 14, 14, 13);
    g.fillRect(x - 38, y - 46, 12, 11);
    g.fillRect(x + 26, y - 46, 12, 11);
    // Window mullions.
    g.fillStyle(0x6b4a2f, 1);
    g.fillRect(x - 32, y - 14, 2, 13);
    g.fillRect(x + 30, y - 14, 2, 13);
    // Hanging sign bracket (board itself carries the name label below).
    g.fillStyle(0x4a3220, 1);
    g.fillRect(x + 46, y - 30, 4, 22);
    g.fillRect(x + 34, y - 30, 16, 4);
    g.fillStyle(0x9a7b4f, 1);
    g.fillRect(x + 36, y - 26, 12, 10);
    this.track(this.lightify(g));

    // Tavern name (proximity-faded, like the signs and NPC labels).
    const t = this.scene.add
      .text(x, y - 104, obj.text ?? "Inn", {
        fontFamily: "monospace",
        fontSize: "11px",
        color: "#f0d9a8",
        backgroundColor: "rgba(10,10,14,0.72)",
        padding: { x: 5, y: 3 },
      })
      .setOrigin(0.5, 1)
      .setDepth(12)
      .setAlpha(0);
    this.track(t);
    this.labels.push({ text: t, x, y: y - 98 });
  }

  /**
   * The stable barn attached to an inn: dark planks, a wide braced double
   * door, and a hayloft gable with hay peeking out. Solid (one tile in the
   * site-solidity set); the horse pen's fence ring surrounds it.
   */
  private buildStable(x: number, y: number): void {
    const g = this.scene.add.graphics();
    // Plank walls.
    g.fillStyle(0x5a4230, 1);
    g.fillRect(x - 40, y - 12, 80, 52);
    g.fillStyle(0x4a3626, 1);
    for (let i = 0; i < 4; i++) g.fillRect(x - 40, y - 4 + i * 12, 80, 2); // plank seams
    // Low wide roof.
    g.fillStyle(0x3a2f22, 1);
    g.fillTriangle(x - 48, y - 12, x + 48, y - 12, x, y - 40);
    g.fillStyle(0x2a2218, 1);
    g.fillRect(x - 48, y - 14, 96, 4);
    // Hayloft gable door + hay peeking out.
    g.fillStyle(0x2a2218, 1);
    g.fillRect(x - 8, y - 34, 16, 14);
    g.fillStyle(0xc2a03e, 1);
    g.fillRect(x - 6, y - 24, 12, 4);
    // Wide braced double door.
    g.fillStyle(0x6b4a2f, 1);
    g.fillRect(x - 20, y + 12, 40, 28);
    g.fillStyle(0x4a3220, 1);
    g.fillRect(x - 1, y + 12, 2, 28); // door split
    g.fillRect(x - 18, y + 14, 15, 3); // braces
    g.fillRect(x + 3, y + 14, 15, 3);
    g.fillRect(x - 18, y + 34, 15, 3);
    g.fillRect(x + 3, y + 34, 15, 3);
    this.track(this.lightify(g));
  }

  /**
   * Gatepost pair for an open hamlet's feature entrance (forest / water /
   * farm): two flanking posts with a lintel — the walk-through tile between
   * them stays clear (non-solid). A faint label names the destination.
   */
  private buildGatepost(x: number, y: number, obj: SiteObject): void {
    const g = this.scene.add.graphics();
    // Flanking posts at the tile edges, center left walkable.
    g.fillStyle(0x6b4a2f, 1);
    g.fillRect(x + 4, y + 6, 8, 46);
    g.fillRect(x + TILE - 12, y + 6, 8, 46);
    // Lintel beam + caps.
    g.fillStyle(0x4a3220, 1);
    g.fillRect(x + 2, y + 2, TILE - 4, 7);
    g.fillStyle(0x7d5a3a, 1);
    g.fillRect(x + 2, y - 2, 12, 5);
    g.fillRect(x + TILE - 14, y - 2, 12, 5);
    this.track(this.lightify(g));

    // Destination label (proximity-faded): "To the hunting woods", etc.
    if (obj.text) {
      const t = this.scene.add
        .text(x + TILE / 2, y - 10, obj.text, {
          fontFamily: "monospace",
          fontSize: "10px",
          color: "#cfe0c2",
          backgroundColor: "rgba(10,10,14,0.66)",
          padding: { x: 4, y: 2 },
        })
        .setOrigin(0.5, 1)
        .setDepth(12)
        .setAlpha(0);
      this.track(t);
      this.labels.push({ text: t, x: x + TILE / 2, y: y - 4 });
    }
  }

  /**
   * Orchard fruit tree: layered canopy (dark base, mid body, light crown)
   * with red fruit dots — multi-tone on purpose so orchards read as planted
   * rows from a distance. Solid (one tile in the site-solidity set).
   */
  private buildOrchard(x: number, y: number): void {
    const g = this.scene.add.graphics();
    // Trunk.
    g.fillStyle(0x5a4230, 1);
    g.fillRect(x + 27, y + 22, 10, 30);
    // Layered canopy.
    g.fillStyle(0x2e4a2a, 1);
    g.fillCircle(x + 32, y + 8, 26);
    g.fillStyle(0x3e6a34, 1);
    g.fillCircle(x + 26, y + 4, 18);
    g.fillCircle(x + 40, y + 10, 16);
    g.fillStyle(0x54854a, 1);
    g.fillCircle(x + 24, y - 2, 10);
    // Fruit dots.
    g.fillStyle(0xc23b2e, 1);
    g.fillCircle(x + 20, y + 6, 3);
    g.fillCircle(x + 40, y + 2, 3);
    g.fillCircle(x + 32, y + 16, 3);
    g.fillCircle(x + 46, y + 14, 3);
    this.track(this.lightify(g));
  }

  /**
   * Pasture livestock (decorative, non-solid): chicken / pig / sheep / cow in
   * the farm pens, plus the inn's pen horse. Each is a tiny multi-tone sprite
   * sized to read inside a single tile next to the hero.
   */
  private buildLivestock(x: number, y: number, obj: SiteObject): void {
    const g = this.scene.add.graphics();
    const cx = x + TILE / 2;
    const cy = y + 36; // feet line, low in the tile
    switch (obj.text) {
      case "horse": {
        // Body + neck + head, dark mane, four legs.
        g.fillStyle(0x6a4a32, 1);
        g.fillRect(cx - 18, cy - 22, 34, 14); // body
        g.fillRect(cx + 12, cy - 34, 10, 16); // neck
        g.fillRect(cx + 14, cy - 38, 12, 8); // head
        g.fillStyle(0x2a1f16, 1);
        g.fillRect(cx + 12, cy - 36, 4, 12); // mane
        g.fillRect(cx - 16, cy - 8, 4, 8); // legs
        g.fillRect(cx - 6, cy - 8, 4, 8);
        g.fillRect(cx + 4, cy - 8, 4, 8);
        g.fillRect(cx + 12, cy - 8, 4, 8);
        break;
      }
      case "cow": {
        // White body with black patches, dark head, pink udder.
        g.fillStyle(0xe8e2d4, 1);
        g.fillRect(cx - 18, cy - 20, 36, 14);
        g.fillStyle(0x2a2a2a, 1);
        g.fillRect(cx - 14, cy - 18, 10, 8);
        g.fillRect(cx + 4, cy - 14, 9, 7);
        g.fillRect(cx + 14, cy - 26, 10, 10); // head
        g.fillStyle(0xe8e2d4, 1);
        g.fillRect(cx - 14, cy - 6, 4, 6); // legs
        g.fillRect(cx - 2, cy - 6, 4, 6);
        g.fillRect(cx + 10, cy - 6, 4, 6);
        break;
      }
      case "sheep": {
        // Fleecy blob on dark legs with a dark face.
        g.fillStyle(0xe8e2d4, 1);
        g.fillCircle(cx, cy - 14, 12);
        g.fillCircle(cx - 8, cy - 10, 8);
        g.fillCircle(cx + 8, cy - 10, 8);
        g.fillStyle(0x3a322a, 1);
        g.fillRect(cx + 8, cy - 20, 8, 7); // face
        g.fillRect(cx - 8, cy - 4, 3, 5); // legs
        g.fillRect(cx + 5, cy - 4, 3, 5);
        break;
      }
      case "pig": {
        // Pink rounded body, snout, curled tail.
        g.fillStyle(0xd98a8a, 1);
        g.fillEllipse(cx, cy - 12, 30, 18);
        g.fillStyle(0xc47676, 1);
        g.fillRect(cx + 10, cy - 14, 8, 8); // snout block
        g.fillStyle(0xd98a8a, 1);
        g.fillRect(cx + 16, cy - 12, 3, 4);
        g.fillStyle(0xc47676, 1);
        g.fillRect(cx - 12, cy - 4, 4, 5); // legs
        g.fillRect(cx + 6, cy - 4, 4, 5);
        break;
      }
      default: {
        // Chicken: small white body, red comb, orange beak.
        g.fillStyle(0xf0ece0, 1);
        g.fillEllipse(cx, cy - 8, 16, 12);
        g.fillCircle(cx + 6, cy - 14, 5); // head
        g.fillStyle(0xc23b2e, 1);
        g.fillRect(cx + 4, cy - 20, 5, 4); // comb
        g.fillStyle(0xd9a44a, 1);
        g.fillRect(cx + 10, cy - 14, 4, 3); // beak
        g.fillStyle(0x3a322a, 1);
        g.fillRect(cx - 4, cy - 2, 2, 4); // legs
        g.fillRect(cx + 2, cy - 2, 2, 4);
        break;
      }
    }
    this.track(this.lightify(g));
  }

  // --- Enterable multi-tile buildings (Part B §2i B3b) ---------------------------
  //
  // Ultima VII / Tibia-style: every house, hut, shop, and tavern is a real
  // building — styled wall ring (plaster / stone / timber), patterned roof
  // (thatch / tile / shingle / slate) with ridge, gable, and chimney, a door
  // that protrudes on its side, and a furnished interior underneath (floor,
  // rugs, partitions, beds, tables, shelves, counters, bars, hearths). The
  // three layers stack interior (depth 0) < walls (1) < roof (11): the roof
  // hides its occupant like a real lid, and update()'s cutaway lifts it
  // (alpha 0) while fading the walls (0.45) as the hero steps inside.
  // Solidity already agrees — sites.ts unions `buildingSolidTiles` into the
  // site-solid map, so what you see is exactly what blocks you.

  /** Deterministic per-building tile hash for texture variation. */
  private static bhash(spec: BuildingSpec, tx: number, tz: number): number {
    return (
      (hashString(spec.id) ^ Math.imul(tx + 4096, 73856093) ^ Math.imul(tz + 4096, 19349663)) >>> 0
    );
  }

  /** Top-left lighting: light band on top/left edges, shadow on bottom/right. */
  private static blockLight(
    g: Phaser.GameObjects.Graphics,
    x: number,
    y: number,
    w: number,
    h: number,
    light: number,
    dark: number,
  ): void {
    g.fillStyle(light, 1);
    g.fillRect(x, y, w, 3);
    g.fillRect(x, y, 3, h);
    g.fillStyle(dark, 1);
    g.fillRect(x, y + h - 3, w, 3);
    g.fillRect(x + w - 3, y, 3, h);
  }

  private buildBuilding(obj: SiteObject): void {
    const spec = obj.b;
    if (!spec) return;
    const { x: px, y: py } = tileToWorld(spec.tx, spec.tz);
    const pw = spec.w * TILE;
    const ph = spec.h * TILE;
    const index = this.buildings.length;

    // Interior: floor, rugs, partitions, furniture (under everything).
    const inner = this.scene.add.graphics();
    this.drawInterior(inner, spec, px, py, pw, ph);
    inner.setDepth(0);
    this.track(this.lightify(inner));

    // Wall ring + door + windows (fades to 0.45 while the hero is inside).
    const walls = this.scene.add.graphics();
    this.drawWalls(walls, spec, px, py, pw, ph);
    walls.setDepth(1);
    this.track(this.lightify(walls));

    // Roof lid: pattern + ridge + gable + chimney (alpha 0 while inside).
    const roof = this.scene.add.graphics();
    this.drawRoof(roof, spec, px, py, pw, ph);
    roof.setDepth(11); // above the hero (10), below labels (12)
    this.track(this.lightify(roof));

    this.buildings.push({ spec, walls, roof, inside: false });
    for (const key of buildingAllTiles(spec)) this.buildingByTile.set(key, index);

    // Named public buildings (taverns, shops) get the proximity label.
    const name = spec.name ?? obj.text;
    if (name && (spec.kind === "inn" || spec.kind === "shop")) {
      const t = this.scene.add
        .text(px + pw / 2, py - 34, name, {
          fontFamily: "monospace",
          fontSize: "11px",
          color: spec.kind === "inn" ? "#f0d9a8" : "#d9e7f0",
          backgroundColor: "rgba(10,10,14,0.72)",
          padding: { x: 5, y: 3 },
        })
        .setOrigin(0.5, 1)
        .setDepth(12)
        .setAlpha(0);
      this.track(t);
      this.labels.push({ text: t, x: px + pw / 2, y: py - 30 });
    }
  }

  /** Interior: floor style, rug overlays, partition runs, furniture pieces. */
  private drawInterior(
    g: Phaser.GameObjects.Graphics,
    spec: BuildingSpec,
    px: number,
    py: number,
    pw: number,
    ph: number,
  ): void {
    const FLOOR: Record<string, { base: number; line: number; light: number }> = {
      boards: { base: 0x8a6a42, line: 0x6a4e2e, light: 0x9a7a50 },
      stone: { base: 0x9a948a, line: 0x787266, light: 0xaca69c },
      dirt: { base: 0x7a6242, line: 0x68523a, light: 0x8a7250 },
    };
    const fp = FLOOR[spec.interior.floor] ?? FLOOR.boards;

    // Floor base + per-tile texture.
    g.fillStyle(fp.base, 1);
    g.fillRect(px, py, pw, ph);
    for (let tz = 0; tz < spec.h; tz++) {
      for (let tx = 0; tx < spec.w; tx++) {
        const { x, y } = tileToWorld(spec.tx + tx, spec.tz + tz);
        const h = SiteManager.bhash(spec, spec.tx + tx, spec.tz + tz);
        if (spec.interior.floor === "boards") {
          g.fillStyle(fp.line, 1);
          g.fillRect(x, y + 10, TILE, 2);
          g.fillRect(x, y + 32, TILE, 2);
          g.fillRect(x, y + 54, TILE, 2);
          // Staggered plank-end seams.
          g.fillStyle(fp.light, 1);
          g.fillRect(x + ((h >> 3) % 40) + 8, y + 2, 2, 8);
          g.fillRect(x + ((h >> 7) % 40) + 8, y + 34, 2, 18);
        } else if (spec.interior.floor === "stone") {
          g.fillStyle(fp.line, 1);
          g.fillRect(x, y + 21, TILE, 2);
          g.fillRect(x, y + 42, TILE, 2);
          g.fillRect(x + 21, y, 2, 21);
          g.fillRect(x + 42 + ((h >> 5) % 8) - 4, y + 23, 2, 19);
          g.fillRect(x + 10 + ((h >> 9) % 40), y + 44, 2, 20);
          if ((h & 7) === 0) {
            g.fillStyle(fp.light, 1);
            g.fillRect(x + 4, y + 4, 14, 12); // a lighter flag
          }
        } else {
          // dirt speckles
          for (let i = 0; i < 4; i++) {
            g.fillStyle(i % 2 === 0 ? fp.line : fp.light, 1);
            g.fillRect(x + ((h >> (i * 4)) % 52) + 4, y + ((h >> (i * 5 + 2)) % 52) + 4, 4, 3);
          }
        }
      }
    }

    // Rug overlays (walkable dressing): border + inner motif.
    const RUGS = [
      { base: 0x8a3b3b, trim: 0xd9b36c },
      { base: 0x3b5a8a, trim: 0xc4b494 },
      { base: 0x3b7a4a, trim: 0xd9b36c },
    ];
    for (const r of spec.interior.rugs) {
      const { x, y } = tileToWorld(spec.tx + r.tx, spec.tz + r.tz);
      const rw = r.w * TILE;
      const rh = r.h * TILE;
      const pal = RUGS[r.variant % RUGS.length];
      g.fillStyle(pal.base, 1);
      g.fillRect(x + 4, y + 4, rw - 8, rh - 8);
      g.fillStyle(pal.trim, 1);
      g.fillRect(x + 4, y + 4, rw - 8, 3);
      g.fillRect(x + 4, y + rh - 7, rw - 8, 3);
      g.fillRect(x + 4, y + 4, 3, rh - 8);
      g.fillRect(x + rw - 7, y + 4, 3, rh - 8);
      g.fillRect(x + rw / 2 - 8, y + rh / 2 - 8, 16, 16); // center motif
      g.fillStyle(pal.base, 1);
      g.fillRect(x + rw / 2 - 4, y + rh / 2 - 4, 8, 8);
    }

    // Partition runs (interior walls; gapAt stays open — matches solidity).
    for (const p of spec.interior.partitions) {
      for (let c = p.from; c <= p.to; c++) {
        if (p.gapAt !== undefined && c === p.gapAt) continue;
        const tx = p.axis === "h" ? spec.tx + c : spec.tx + p.cross;
        const tz = p.axis === "h" ? spec.tz + p.cross : spec.tz + c;
        const { x, y } = tileToWorld(tx, tz);
        g.fillStyle(0xc4b494, 1); // plaster interior wall
        g.fillRect(x, y, TILE, TILE);
        g.fillStyle(0x6b4a2f, 1); // timber trim
        g.fillRect(x, y, TILE, 6);
        g.fillRect(x + 8, y, 5, TILE);
        g.fillRect(x + TILE - 13, y, 5, TILE);
        SiteManager.blockLight(g, x, y, TILE, TILE, 0xd6c8a8, 0x8a7a5a);
      }
    }

    // Furniture pieces (painter order: as generated, solids last-ish).
    for (const f of spec.interior.furniture) this.drawFurniture(g, spec, f);

    // Hearth fire → registered warm point light (reads at night, flickers).
    for (const f of spec.interior.furniture) {
      if (f.kind !== "hearth") continue;
      const { x, y } = tileToWorld(spec.tx + f.tx, spec.tz + f.tz);
      const key = `hearth-${spec.id}`;
      this.opts.pointLights.attach(key, {
        x: x + TILE / 2,
        y: y + TILE / 2,
        radius: 95,
        color: 0xf0a03c,
        intensity: 0.5,
        flicker: { amplitude: 0.18, speed: 3.1 },
      });
      this.lightKeys.push(key);
    }
  }

  /** One furniture piece at its footprint-relative tiles, chunky + lit. */
  private drawFurniture(
    g: Phaser.GameObjects.Graphics,
    spec: BuildingSpec,
    f: FurnitureItem,
  ): void {
    const { x, y } = tileToWorld(spec.tx + f.tx, spec.tz + f.tz);
    const w = f.w * TILE;
    const h = f.h * TILE;
    const dark = 0x3a2c1e;
    switch (f.kind) {
      case "bed": {
        g.fillStyle(0x5e422a, 1); // frame
        g.fillRect(x + 4, y + 4, w - 8, h - 8);
        g.fillStyle(0xd9d2c0, 1); // mattress
        g.fillRect(x + 8, y + 8, w - 16, h - 16);
        const BLANKET = [0x8a3b3b, 0x3b5a8a, 0x3b7a4a];
        g.fillStyle(BLANKET[f.variant % 3], 1); // blanket over the foot
        g.fillRect(x + 8, y + h * 0.45, w - 16, h * 0.55 - 8);
        g.fillStyle(0xf0ead8, 1); // pillow at the head
        g.fillRect(x + 12, y + 10, w - 24, 12);
        SiteManager.blockLight(g, x + 4, y + 4, w - 8, h - 8, 0x7d5a3a, dark);
        break;
      }
      case "table": {
        g.fillStyle(dark, 1); // legs first (under the top)
        g.fillRect(x + 8, y + h - 14, 8, 12);
        g.fillRect(x + w - 16, y + h - 14, 8, 12);
        g.fillStyle(0x7d5a3a, 1); // top
        g.fillRect(x + 4, y + 8, w - 8, h - 18);
        g.fillStyle(0x916c48, 1); // lit surface
        g.fillRect(x + 4, y + 8, w - 8, 6);
        g.fillStyle(dark, 1); // apron shadow
        g.fillRect(x + 4, y + h - 16, w - 8, 6);
        break;
      }
      case "chair": {
        g.fillStyle(0x6b4a2f, 1);
        g.fillRect(x + 18, y + 10, 28, 8); // backrest (faces down-table)
        g.fillStyle(0x7d5a3a, 1);
        g.fillRect(x + 16, y + 18, 32, 14); // seat
        g.fillStyle(dark, 1);
        g.fillRect(x + 18, y + 32, 6, 10); // legs
        g.fillRect(x + 40, y + 32, 6, 10);
        break;
      }
      case "shelf": {
        g.fillStyle(0x4a3220, 1); // carcass
        g.fillRect(x + 6, y + 4, w - 12, h - 8);
        g.fillStyle(0x2a1f14, 1); // recessed back
        g.fillRect(x + 10, y + 8, w - 20, h - 16);
        const BOOKS = [0x8a3b3b, 0x3b5a8a, 0x3b7a4a, 0xd9a44a, 0x7a4a8a];
        const bh = SiteManager.bhash(spec, spec.tx + f.tx, spec.tz + f.tz);
        for (let row = 0; row < 2; row++) {
          const sy = y + 12 + row * ((h - 20) / 2);
          g.fillStyle(0x6b4a2f, 1); // shelf plank
          g.fillRect(x + 10, sy + 14, w - 20, 4);
          for (let b = 0; b < 4; b++) {
            const c = BOOKS[(bh >> ((row * 4 + b) % 20)) % BOOKS.length];
            g.fillStyle(c, 1); // book spines
            g.fillRect(x + 13 + b * 9, sy, 6, 14);
          }
        }
        SiteManager.blockLight(g, x + 6, y + 4, w - 12, h - 8, 0x6b4a2f, dark);
        break;
      }
      case "counter":
      case "bar": {
        const isBar = f.kind === "bar";
        g.fillStyle(isBar ? 0x54371f : 0x6b4a2f, 1); // front
        g.fillRect(x + 4, y + 14, w - 8, h - 18);
        g.fillStyle(isBar ? 0x7d5a3a : 0x9a7a50, 1); // lit top
        g.fillRect(x + 4, y + 8, w - 8, 10);
        g.fillStyle(dark, 1); // panel grooves
        for (let i = 1; i < f.w; i++) g.fillRect(x + i * TILE - 2, y + 18, 3, h - 24);
        g.fillRect(x + 8, y + h - 12, w - 16, 5);
        if (isBar) {
          // Mugs on the bar top.
          g.fillStyle(0xc4b494, 1);
          g.fillRect(x + 16, y + 2, 10, 8);
          g.fillRect(x + w - 30, y + 2, 10, 8);
          g.fillStyle(dark, 1);
          g.fillRect(x + 26, y + 4, 3, 4); // handles
          g.fillRect(x + w - 20, y + 4, 3, 4);
        } else {
          // Shop goods: small wares boxes on the counter.
          const bh = SiteManager.bhash(spec, spec.tx + f.tx, spec.tz + f.tz);
          const WARES = [0xd9a44a, 0x8a3b3b, 0x3b7a4a, 0xc4b494];
          for (let i = 0; i < f.w; i++) {
            g.fillStyle(WARES[(bh >> (i * 5)) % WARES.length], 1);
            g.fillRect(x + i * TILE + 14, y + 2, 12, 8);
            g.fillStyle(0x5e422a, 1);
            g.fillRect(x + i * TILE + 14, y + 2, 12, 3);
          }
        }
        SiteManager.blockLight(g, x + 4, y + 8, w - 8, h - 12, 0x9a7a50, dark);
        break;
      }
      case "stool": {
        g.fillStyle(0x7d5a3a, 1);
        g.fillRect(x + 22, y + 22, 20, 8); // seat
        g.fillStyle(dark, 1);
        g.fillRect(x + 29, y + 30, 6, 12); // pedestal
        g.fillRect(x + 24, y + 42, 16, 4); // base
        break;
      }
      case "crate": {
        g.fillStyle(0x8f6a46, 1);
        g.fillRect(x + 8, y + 8, w - 16, h - 16);
        g.fillStyle(0x5e422a, 1); // brace bands
        g.fillRect(x + 8, y + 8, w - 16, 4);
        g.fillRect(x + 8, y + h - 12, w - 16, 4);
        g.fillRect(x + w / 2 - 2, y + 8, 4, h - 16);
        SiteManager.blockLight(g, x + 8, y + 8, w - 16, h - 16, 0xa5805a, dark);
        break;
      }
      case "barrel": {
        g.fillStyle(0x7d5a3a, 1);
        g.fillRect(x + 14, y + 6, w - 28, h - 12);
        g.fillStyle(0x916c48, 1); // stave highlight
        g.fillRect(x + 18, y + 6, 6, h - 12);
        g.fillStyle(0x4a463e, 1); // iron bands
        g.fillRect(x + 14, y + 12, w - 28, 4);
        g.fillRect(x + 14, y + h - 18, w - 28, 4);
        g.fillStyle(0x5e422a, 1); // lid rim
        g.fillRect(x + 14, y + 6, w - 28, 4);
        break;
      }
      case "hearth": {
        g.fillStyle(0x7a756a, 1); // stone surround
        g.fillRect(x + 4, y + 4, w - 8, h - 8);
        g.fillStyle(0x5a5348, 1); // mortar speckle
        g.fillRect(x + 10, y + 10, 12, 6);
        g.fillRect(x + w - 24, y + 18, 12, 6);
        g.fillStyle(0x241a12, 1); // firebox
        g.fillRect(x + 12, y + 16, w - 24, h - 28);
        // Fire: layered pixels (bottom-up: red, orange, gold core).
        g.fillStyle(0xc23b2e, 1);
        g.fillRect(x + 16, y + h - 20, w - 32, 6);
        g.fillStyle(0xd9642a, 1);
        g.fillRect(x + 20, y + h - 26, w - 40, 8);
        g.fillStyle(0xf0a03c, 1);
        g.fillRect(x + 24, y + h - 30, w - 48, 6);
        g.fillStyle(0xffd166, 1);
        g.fillRect(x + w / 2 - 5, y + h - 28, 10, 4);
        g.fillStyle(0x5e422a, 1); // mantel
        g.fillRect(x + 2, y + 4, w - 4, 6);
        SiteManager.blockLight(g, x + 4, y + 4, w - 8, h - 8, 0x9a948a, 0x4a463e);
        break;
      }
      case "plant": {
        g.fillStyle(0x9a5a3a, 1); // terracotta pot
        g.fillRect(x + 22, y + 34, 20, 14);
        g.fillStyle(0x7a452c, 1);
        g.fillRect(x + 22, y + 34, 20, 4);
        g.fillStyle(0x2c5c38, 1); // foliage cluster
        g.fillRect(x + 18, y + 16, 12, 12);
        g.fillRect(x + 28, y + 10, 12, 14);
        g.fillRect(x + 34, y + 20, 12, 10);
        g.fillStyle(0x3b7a4a, 1); // lit leaves
        g.fillRect(x + 30, y + 12, 6, 6);
        g.fillRect(x + 20, y + 18, 5, 5);
        break;
      }
      default:
        break; // partition: drawn in the partitions pass
    }
  }

  /** Wall ring: styled blocks, door assembly on its side, windows, parapet. */
  private drawWalls(
    g: Phaser.GameObjects.Graphics,
    spec: BuildingSpec,
    px: number,
    py: number,
    pw: number,
    ph: number,
  ): void {
    const WALL: Record<string, { base: number; light: number; dark: number; trim: number }> = {
      plaster: { base: 0xc4b494, light: 0xd6c8a8, dark: 0x8a7a5a, trim: 0x6b4a2f },
      stone: { base: 0x8a8274, light: 0x9c9484, dark: 0x665e50, trim: 0x5a5348 },
      timber: { base: 0x7d5a3a, light: 0x916c48, dark: 0x5c4128, trim: 0x4a3220 },
    };
    const wp = WALL[spec.wall] ?? WALL.plaster;
    const door = doorTile(spec);

    for (let tz = 0; tz < spec.h; tz++) {
      for (let tx = 0; tx < spec.w; tx++) {
        const onRing = tx === 0 || tx === spec.w - 1 || tz === 0 || tz === spec.h - 1;
        if (!onRing) continue;
        const wx = spec.tx + tx;
        const wz = spec.tz + tz;
        if (wx === door.tx && wz === door.tz) continue; // doorway drawn separately
        const { x, y } = tileToWorld(wx, wz);
        const bh = SiteManager.bhash(spec, wx, wz);

        g.fillStyle(wp.base, 1);
        g.fillRect(x, y, TILE, TILE);
        if (spec.wall === "plaster") {
          g.fillStyle(wp.trim, 1); // timber framing: studs + rail
          g.fillRect(x + 12, y, 6, TILE);
          g.fillRect(x + TILE - 18, y, 6, TILE);
          g.fillRect(x, y + 12, TILE, 5);
        } else if (spec.wall === "stone") {
          g.fillStyle(wp.trim, 1); // mortar courses, staggered joints
          g.fillRect(x, y + 20, TILE, 2);
          g.fillRect(x, y + 42, TILE, 2);
          g.fillRect(x + 20, y, 2, 20);
          g.fillRect(x + 42, y + 22, 2, 20);
          g.fillRect(x + 14, y + 44, 2, 20);
          if ((bh & 7) === 0) {
            g.fillStyle(wp.light, 1); // a lighter block
            g.fillRect(x + 4, y + 24, 14, 14);
          }
        } else {
          g.fillStyle(wp.dark, 1); // vertical planks
          for (let i = 0; i < 5; i++) g.fillRect(x + 6 + i * 12, y, 3, TILE);
          g.fillStyle(wp.trim, 1); // corner posts + rail
          g.fillRect(x, y, 6, TILE);
          g.fillRect(x + TILE - 6, y, 6, TILE);
          g.fillRect(x, y + 30, TILE, 5);
        }
        SiteManager.blockLight(g, x, y, TILE, TILE, wp.light, wp.dark);
      }
    }

    // North parapet: a dark cap band suggesting wall height toward camera.
    g.fillStyle(wp.dark, 1);
    g.fillRect(px, py - 10, pw, 10);
    g.fillStyle(wp.trim, 1);
    g.fillRect(px, py - 10, pw, 3);

    // Windows on deterministic non-door ring tiles (amber for inn/shop).
    const ring: { tx: number; tz: number }[] = [];
    for (let tz = 0; tz < spec.h; tz++) {
      for (let tx = 0; tx < spec.w; tx++) {
        const onRing = tx === 0 || tx === spec.w - 1 || tz === 0 || tz === spec.h - 1;
        const isCorner =
          (tx === 0 || tx === spec.w - 1) && (tz === 0 || tz === spec.h - 1);
        if (!onRing || isCorner) continue;
        if (spec.tx + tx === door.tx && spec.tz + tz === door.tz) continue;
        ring.push({ tx: spec.tx + tx, tz: spec.tz + tz });
      }
    }
    if (ring.length > 0) {
      const bh = hashString(spec.id) >>> 0;
      const picks = ring.length > 2 ? [ring[bh % ring.length], ring[(bh >> 4) % ring.length]] : [ring[0]];
      const glass = spec.kind === "inn" || spec.kind === "shop" ? 0xd9a44a : 0x2a3a4a;
      for (const wnd of picks) {
        const { x, y } = tileToWorld(wnd.tx, wnd.tz);
        g.fillStyle(0x4a3220, 1); // frame
        g.fillRect(x + 18, y + 18, 28, 26);
        g.fillStyle(glass, 1); // pane
        g.fillRect(x + 21, y + 21, 22, 20);
        g.fillStyle(0x4a3220, 1); // mullions
        g.fillRect(x + 31, y + 21, 3, 20);
        g.fillRect(x + 21, y + 30, 22, 2);
        g.fillStyle(0x9a948a, 1); // stone sill
        g.fillRect(x + 16, y + 44, 32, 4);
      }
    }

    this.drawDoorway(g, spec, door.tx, door.tz);
  }

  /** Door frame + open panel + threshold + light spill, oriented per side. */
  private drawDoorway(
    g: Phaser.GameObjects.Graphics,
    spec: BuildingSpec,
    tx: number,
    tz: number,
  ): void {
    const { x, y } = tileToWorld(tx, tz);
    const spill = spec.kind === "inn" || spec.kind === "shop" ? 0.5 : 0.3;
    switch (spec.doorSide) {
      case "s": {
        g.fillStyle(0x4a3220, 1); // frame posts (protrude past the south edge)
        g.fillRect(x + 10, y + TILE - 18, 9, 24);
        g.fillRect(x + TILE - 19, y + TILE - 18, 9, 24);
        g.fillStyle(0x241a12, 1); // dark opening
        g.fillRect(x + 19, y + TILE - 14, TILE - 38, 14);
        g.fillStyle(0x5e422a, 1); // open panel along the left jamb
        g.fillRect(x + 12, y + TILE - 32, 6, 18);
        g.fillStyle(0xd9b36c, 1); // knob
        g.fillRect(x + 15, y + TILE - 26, 3, 3);
        g.fillStyle(0x9a948a, 1); // threshold
        g.fillRect(x + 14, y + TILE - 4, TILE - 28, 4);
        g.fillStyle(0xd9a44a, spill); // light spill on the step
        g.fillRect(x + 14, y + TILE + 2, TILE - 28, 5);
        break;
      }
      case "n": {
        g.fillStyle(0x4a3220, 1);
        g.fillRect(x + 10, y - 6, 9, 24);
        g.fillRect(x + TILE - 19, y - 6, 9, 24);
        g.fillStyle(0x241a12, 1);
        g.fillRect(x + 19, y, TILE - 38, 14);
        g.fillStyle(0x5e422a, 1);
        g.fillRect(x + TILE - 18, y + 14, 6, 18);
        g.fillStyle(0xd9b36c, 1);
        g.fillRect(x + TILE - 16, y + 20, 3, 3);
        g.fillStyle(0x9a948a, 1);
        g.fillRect(x + 14, y, TILE - 28, 4);
        g.fillStyle(0xd9a44a, spill);
        g.fillRect(x + 14, y - 7, TILE - 28, 5);
        break;
      }
      case "w": {
        g.fillStyle(0x4a3220, 1);
        g.fillRect(x - 6, y + 10, 24, 9);
        g.fillRect(x - 6, y + TILE - 19, 24, 9);
        g.fillStyle(0x241a12, 1);
        g.fillRect(x, y + 19, 14, TILE - 38);
        g.fillStyle(0x5e422a, 1);
        g.fillRect(x + 14, y + 12, 18, 6);
        g.fillStyle(0xd9b36c, 1);
        g.fillRect(x + 20, y + 15, 3, 3);
        g.fillStyle(0x9a948a, 1);
        g.fillRect(x, y + 14, 4, TILE - 28);
        g.fillStyle(0xd9a44a, spill);
        g.fillRect(x - 7, y + 14, 5, TILE - 28);
        break;
      }
      case "e": {
        g.fillStyle(0x4a3220, 1);
        g.fillRect(x + TILE - 18, y + 10, 24, 9);
        g.fillRect(x + TILE - 18, y + TILE - 19, 24, 9);
        g.fillStyle(0x241a12, 1);
        g.fillRect(x + TILE - 14, y + 19, 14, TILE - 38);
        g.fillStyle(0x5e422a, 1);
        g.fillRect(x + TILE - 32, y + TILE - 18, 18, 6);
        g.fillStyle(0xd9b36c, 1);
        g.fillRect(x + TILE - 26, y + TILE - 15, 3, 3);
        g.fillStyle(0x9a948a, 1);
        g.fillRect(x + TILE - 4, y + 14, 4, TILE - 28);
        g.fillStyle(0xd9a44a, spill);
        g.fillRect(x + TILE + 2, y + 14, 5, TILE - 28);
        break;
      }
    }
  }

  /** Roof lid: eaves, style pattern, ridge, gable + attic window, chimney. */
  private drawRoof(
    g: Phaser.GameObjects.Graphics,
    spec: BuildingSpec,
    px: number,
    py: number,
    pw: number,
    ph: number,
  ): void {
    const ROOF: Record<string, { base: number; light: number; dark: number }> = {
      thatch: { base: 0xb8963f, light: 0xd0af58, dark: 0x8f732c },
      tile: { base: 0x9a4a35, light: 0xb5604a, dark: 0x76342a },
      shingle: { base: 0x7a5a3a, light: 0x8f6c48, dark: 0x5c422a },
      slate: { base: 0x5a6a7a, light: 0x6d7f90, dark: 0x45525f },
    };
    const rp = ROOF[spec.roof] ?? ROOF.tile;
    const ex = 6; // eave overhang
    const rx = px - ex;
    const ry = py - ex;
    const rw = pw + ex * 2;
    const rh = ph + ex * 2;

    // Base slab + eave fascia (lit north edge, shadowed south edge).
    g.fillStyle(rp.base, 1);
    g.fillRect(rx, ry, rw, rh);
    g.fillStyle(rp.light, 1);
    g.fillRect(rx, ry, rw, 4);
    g.fillStyle(rp.dark, 1);
    g.fillRect(rx, ry + rh - 4, rw, 4);

    // Style pattern across the slab.
    if (spec.roof === "thatch") {
      for (let y = ry + 8; y < ry + rh - 6; y += 9) {
        g.fillStyle(rp.dark, 1);
        g.fillRect(rx + 3, y, rw - 6, 2);
        g.fillStyle(rp.light, 1);
        for (let x = rx + 6; x < rx + rw - 10; x += 22) g.fillRect(x, y + 3, 12, 2);
      }
    } else if (spec.roof === "tile") {
      let row = 0;
      for (let y = ry + 6; y < ry + rh - 6; y += 10, row++) {
        g.fillStyle(rp.dark, 1);
        g.fillRect(rx, y + 7, rw, 3); // row seam
        g.fillStyle(rp.light, 1);
        for (let x = rx + (row % 2 === 0 ? 4 : 12); x < rx + rw - 8; x += 16) {
          g.fillRect(x, y, 10, 6); // scalloped tile faces
        }
      }
    } else if (spec.roof === "shingle") {
      let row = 0;
      for (let y = ry + 5; y < ry + rh - 5; y += 8, row++) {
        g.fillStyle(rp.dark, 1);
        for (let x = rx + (row % 2 === 0 ? 2 : 8); x < rx + rw - 6; x += 12) {
          g.fillRect(x, y, 8, 5); // staggered shingle ends
        }
      }
    } else {
      // slate: crisp courses + occasional bright tile
      let row = 0;
      for (let y = ry + 5; y < ry + rh - 5; y += 9, row++) {
        g.fillStyle(rp.dark, 1);
        g.fillRect(rx, y + 6, rw, 2);
        if ((row & 3) === 1) {
          g.fillStyle(rp.light, 1);
          g.fillRect(rx + 10 + ((row * 37) % (rw - 30)), y, 14, 5);
        }
      }
    }

    // Ridge line (horizontal when the building is wide, else vertical).
    g.fillStyle(rp.dark, 1);
    if (pw >= ph) {
      g.fillRect(rx, py + ph / 2 - 3, rw, 6);
      g.fillStyle(rp.light, 1);
      g.fillRect(rx, py + ph / 2 - 3, rw, 2);
    } else {
      g.fillRect(px + pw / 2 - 3, ry, 6, rh);
      g.fillStyle(rp.light, 1);
      g.fillRect(px + pw / 2 - 3, ry, 2, rh);
    }

    // Gable rising off the north edge (the building's silhouette from the
    // road) + a small attic window; chimney for hearth-equipped kinds.
    const gableW = Math.min(rw - 24, pw * 0.62);
    const gx = px + pw / 2 - gableW / 2;
    const gableTop = ry - 24;
    g.fillStyle(rp.base, 1);
    g.fillTriangle(gx, ry + 2, gx + gableW, ry + 2, gx + gableW / 2, gableTop);
    g.fillStyle(rp.dark, 1); // gable rake edges
    g.fillRect(gx, ry - 2, gableW, 4);
    g.fillStyle(rp.light, 1);
    g.fillRect(gx + gableW / 2 - 2, gableTop, 4, 10); // ridge cap peak
    const atticGlass = spec.kind === "inn" || spec.kind === "shop" ? 0xd9a44a : 0x2a3a4a;
    g.fillStyle(0x4a3220, 1);
    g.fillRect(gx + gableW / 2 - 7, gableTop + 12, 14, 12);
    g.fillStyle(atticGlass, 1);
    g.fillRect(gx + gableW / 2 - 5, gableTop + 14, 10, 8);

    if (spec.kind === "house" || spec.kind === "inn" || spec.kind === "shop") {
      const chx = px + pw * 0.76;
      const chy = py + 6;
      g.fillStyle(0x7a756a, 1); // stone chimney
      g.fillRect(chx, chy, 16, 26);
      g.fillStyle(0x5a5348, 1);
      g.fillRect(chx, chy, 16, 5); // crown
      g.fillStyle(0x241a12, 1);
      g.fillRect(chx + 4, chy + 1, 8, 3); // flue
      g.fillStyle(0x8a8274, 0.5); // a wisp of smoke
      g.fillRect(chx + 6, chy - 8, 4, 4);
      g.fillRect(chx + 9, chy - 14, 4, 4);
    }
  }

  /**
   * NPC: a proportional 32×32 pixel-art sprite (B3b — the same 1.5× bake
   * pipeline as the hero and enemies, so townsfolk stand exactly as tall),
   * with a proximity-faded name label and an invisible tap zone dispatching
   * `obsidian-interact` (M3b's shop/quest dialogs subscribe on the React
   * side).
   */
  private buildNpc(x: number, y: number, obj: SiteObject): void {
    const kind: NpcKind =
      obj.kind === "vendor" ? "vendor" : obj.kind === "trainer" ? "trainer" : "questGiver";
    // generateTexture redraws on an existing key, so re-baking per site
    // rebuild (save load / town switch) is safe.
    bakeNpcTexture(this.scene, kind);
    // Feet land on the old figure's ground line (y + 18): a 48px sprite at
    // scale 1.5 centered at y - 6 spans y - 30 .. y + 18.
    const sprite = this.scene.add
      .image(x, y - 6, npcTextureKey(kind))
      .setOrigin(0.5, 0.5)
      .setScale(1.5)
      .setDepth(6); // character band: above enemies (5), below hero (10)
    this.track(this.lightify(sprite));

    // Name label (proximity-faded).
    const t = this.scene.add
      .text(
        x,
        y - 34,
        obj.text ??
          (obj.kind === "vendor" ? "Vendor" : obj.kind === "trainer" ? "Trainer" : "Elder"),
        {
        fontFamily: "monospace",
        fontSize: "11px",
        color: "#e7d9c7",
        backgroundColor: "rgba(10,10,14,0.72)",
        padding: { x: 5, y: 3 },
      })
      .setOrigin(0.5, 1)
      .setDepth(12)
      .setAlpha(0);
    this.track(t);
    this.labels.push({ text: t, x, y: y - 30 });

    // Quest-giver (and the tutorial trainer) get a bobbing gold "!" — the
    // classic "talk to me" beacon. Placed clear of the 48px sprite (x ± 24)
    // and its staff. Only the giver's beacon tracks the quest slot; the
    // trainer's is a permanent orientation cue in the safe yard.
    if (obj.kind === "questGiver" || obj.kind === "trainer") {
      const bang = this.scene.add
        .text(x + 26, y - 32, "!", {
          fontFamily: "monospace",
          fontSize: "18px",
          color: "#ffd166",
          fontStyle: "bold",
        })
        .setOrigin(0.5)
        .setDepth(12);
      this.track(bang);
      if (obj.kind === "questGiver") this.questBangs.push(bang);
      this.scene.tweens.add({
        targets: bang,
        y: y - 36,
        duration: 600,
        yoyo: true,
        repeat: -1,
        ease: "Sine.easeInOut",
      });
    }

    // Tap zone: dispatches the decoupled interact event (React handles M3b).
    const zone = this.scene.add.zone(x, y + 4, 72, 72).setInteractive();
    zone.on("pointerdown", () => {
      const payload: SiteInteractPayload = {
        kind:
          obj.kind === "vendor" ? "vendor" : obj.kind === "trainer" ? "trainer" : "questGiver",
        id: obj.id ?? obj.kind,
        name: obj.text ?? "Stranger",
      };
      window.dispatchEvent(new CustomEvent("obsidian-interact", { detail: payload }));
    });
    this.track(zone);
    this.interactives.push(zone);
  }
}
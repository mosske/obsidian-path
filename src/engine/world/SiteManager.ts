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
  kind: "vendor" | "questGiver";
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
}

/** Stable light key for the tutorial portal. */
const PORTAL_LIGHT_KEY = "site:portal";

/** Distance (px) at which proximity labels fade fully in. */
const LABEL_RADIUS = 176;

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
   * block movement (fences, house walls, wells). Rebuilt with every site list
   * and read by the scene's solidity query through `isSolidTile`.
   */
  private solidTiles: Set<string> = new Set();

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
   * site contains it, or null when the tile is pure wilderness (terrain falls
   * back to the noise biome). Wired into TerrainSystem.tileBiomeOverride.
   */
  public biomeAtTile(ix: number, iz: number): string | null {
    for (const s of this.sites) {
      if (ix >= s.rect.tx0 && ix <= s.rect.tx1 && iz >= s.rect.tz0 && iz <= s.rect.tz1) {
        return s.biome;
      }
    }
    return null;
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
   * hero at its center; the town re-seats them just inside the south gate.
   * Null for wilderness deaths (the scene falls back to its legacy scatter).
   */
  public respawnAnchor(x: number, y: number): { x: number; y: number } | null {
    for (const s of this.sites) {
      if (!inRect(s.rect, x, y)) continue;
      if (s.kind === "tutorial") return tileToWorld(0, 0);
      return this.townSpawnAnchor();
    }
    return null;
  }

  /**
   * Spawn point just inside the town's south gate — the portal's arrival
   * point (and the town's respawn anchor). Null when no town site exists.
   */
  public townSpawnAnchor(): { x: number; y: number } | null {
    for (const s of this.sites) {
      if (s.kind !== "town") continue;
      const cx = Math.round((s.rect.tx0 + s.rect.tx1) / 2);
      return tileToWorld(cx, s.rect.tz1 - 1);
    }
    return null;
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
    // fences, house walls, and wells block movement; the portal and NPC
    // zones stay walkable so travel + interactions keep working.
    this.solidTiles = buildSiteSoliditySet(this.sites);
    const dummySpots: { x: number; y: number }[] = [];

    for (const site of this.sites) {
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
            this.buildHouse(x, y);
            break;
          case "well":
            this.buildWell(x, y);
            break;
          case "fence":
            this.buildFence(x, y);
            break;
          case "vendor":
          case "questGiver":
            this.buildNpc(x, y, obj);
            break;
        }
      }
    }

    // Dummies last: they route through combat.onSpawn (lightify + lights).
    for (const spot of dummySpots) {
      const dummy = await this.opts.combat.spawnAt("dummy", spot.x, spot.y);
      if (dummy) this.dummies.push(dummy);
    }

    this._ready = true;
    // Sync fresh beacons with the current quest slot (a restored save may
    // already carry an accepted quest — the "!" should not greet them).
    this.onQuestUpdate();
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
    this.portal = null;
    this._portalArmed = true;
    this.opts.pointLights.detach(PORTAL_LIGHT_KEY);
    this.opts.invalidateLight?.(PORTAL_LIGHT_KEY);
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
      const target = d < LABEL_RADIUS ? 1 : 0;
      l.text.setAlpha(l.text.alpha + (target - l.text.alpha) * 0.18);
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

  /**
   * NPC: a small cloaked figure with a proximity-faded name label and an
   * invisible tap zone dispatching `obsidian-interact` (M3b's shop/quest
   * dialogs subscribe on the React side).
   */
  private buildNpc(x: number, y: number, obj: SiteObject): void {
    const isVendor = obj.kind === "vendor";
    const cloak = isVendor ? 0x7a5a3a : 0x5a4a7a;
    const g = this.scene.add.graphics();
    // Cloak + head + hood accent.
    g.fillStyle(cloak, 1);
    g.fillRect(x - 10, y - 8, 20, 26);
    g.fillStyle(0x3a2f22, 1);
    g.fillRect(x - 9, y - 22, 18, 6);
    g.fillStyle(0xd9b390, 1);
    g.fillCircle(x, y - 14, 8);
    this.track(this.lightify(g));

    // Name label (proximity-faded).
    const t = this.scene.add
      .text(x, y - 34, obj.text ?? (isVendor ? "Vendor" : "Elder"), {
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

    // Quest-giver gets a bobbing gold "!" — the classic quest beacon.
    if (obj.kind === "questGiver") {
      const bang = this.scene.add
        .text(x + 16, y - 30, "!", {
          fontFamily: "monospace",
          fontSize: "18px",
          color: "#ffd166",
          fontStyle: "bold",
        })
        .setOrigin(0.5)
        .setDepth(12);
      this.track(bang);
      this.questBangs.push(bang);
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
        kind: obj.kind === "vendor" ? "vendor" : "questGiver",
        id: obj.id ?? obj.kind,
        name: obj.text ?? "Stranger",
      };
      window.dispatchEvent(new CustomEvent("obsidian-interact", { detail: payload }));
    });
    this.track(zone);
    this.interactives.push(zone);
  }
}
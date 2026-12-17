import * as Phaser from "phaser";
import { Player } from "../entities/player";
import type { Enemy } from "../entities/enemy";
import { TouchInput } from "../entities/TouchInput";
import { TerrainSystem, TILE } from "../systems/terrain";
import { CombatSystem } from "../combat/combatSystem";
import { EffectSystem } from "../combat/EffectSystem";
import { TurnDirector, TURN_STEP_MS, TURN_ENEMY_BEAT_MS } from "../combat/turnDirector";
import { getInstance, GameManager, HudSnapshot } from "../gameState/gameManager";
import { EQUIP_SLOTS, InventoryStore } from "../gameState/inventory";
import { CharacterStore } from "../gameState/character";
import {
  dodgeCooldownMs,
  meleeDamageBonus,
  rangedDamageBonus,
  maxVitalityFromCon,
  mergeBonuses,
  speedMultiplier,
  type ItemBonuses,
} from "../gameState/stats";
import { AudioManager } from "../systems/AudioManager";
import { BIOME_AMBIENT_TINTS, LightingSystem, type DayPhase } from "../systems/LightingSystem";
import { SaveManager, type SavePayload, type SaveSlotRecord } from "../systems/saveManager";
import { consumePendingLoad, peekPendingLoad } from "../gameState/loadIntent";
import { getSettings } from "../gameState/settings";
import {
  canRest,
  CANNOT_REST_MESSAGE,
  nightFractionOfWindow,
  restAmbushChance,
  restHealFor,
} from "../systems/restSystem";
import { LightSourceRegistry } from "../systems/LightSourceRegistry";
import { OcclusionSystem } from "../systems/OcclusionSystem";
import { ShadowMaskSystem } from "../systems/ShadowMaskSystem";
import { StatusEffectSystem } from "../systems/statusEffects";
import { WardenManager } from "../gameState/wardens";
import { Boss, BossDef } from "../entities/boss";
import { STARTING_GEAR, ITEMS } from "../items/item";
import type { ItemDef, ProjectileFlavor } from "../items/item";
import { SiteManager } from "../world/SiteManager";
import { generateSites, generateFarmPlans, makeSettlementSite, worldToTile } from "../world/sites";
import { generateSettlements, type Settlement } from "../world/settlements";
import { buildRoadNetwork } from "../world/roads";
import { findPath, nearestWalkableTile, type Tile } from "../world/pathfind";
import { createSolidityQuery, type SolidityEnv, type SolidityQuery } from "../world/solidity";
import { getTownState, type TownSnapshot } from "../gameState/townState";
import { getQuestSystem } from "../gameState/quests";
import { isWorldInputEnabled } from "../gameState/uiInput";
import { getMinimapStore, minimapTileColor, type MinimapMarker } from "../gameState/minimap";
import { getWorldSeed, setWorldSeed, DEFAULT_WORLD_SEED } from "../world/worldSeed";
import { ensurePlayableWorldSeed } from "../world/seedCheck";

/**
 * Fold every equipped item's bonuses into one ItemBonuses block (the shape the
 * CharacterStore's stat pipeline consumes). Bags/pouches carry none, so this
 * is safe across all six paper-doll slots.
 */
function equipmentBonuses(): ItemBonuses {
  const inv = InventoryStore.getInstance();
  const list: ItemBonuses[] = [];
  for (const slot of EQUIP_SLOTS) {
    const key = inv.equipped[slot];
    if (!key) continue;
    const def = inv.find(key);
    if (def?.bonuses) list.push(def.bonuses);
  }
  return mergeBonuses(list);
}

/**
 * Main gameplay scene.
 *
 * Wires the systems together: a Player entity (8-directional movement), an
 * orthographic camera that follows it, a TerrainSystem painting noise-driven
 * biome tiles each frame, and a CombatSystem spawning biome-tied enemies that
 * chase and strike the player. On death the GameManager persists the run to a
 * save slot, descends deeper, and respawns a fresh pack; the scene shows a
 * "YOU DIED" beat and lets the player restart (click) or auto-descend.
 */
export class GameScene extends Phaser.Scene {
  private terrain!: TerrainSystem;

  /** Dynamic ambient lighting + day/night sky clock (Lighting Phase A). */
  private lighting!: LightingSystem;
  /** Dynamic point lights: equipment glows, enemy eyes, Veil-zone pools (Phase B). */
  private pointLights!: LightSourceRegistry;
  /** Light occlusion raycasting (Phase C). Open world today; towns plug in later. */
  private occlusion!: OcclusionSystem;
  /** Shadow-mask darkness veil with light cut-outs (Phase D). */
  private shadows!: ShadowMaskSystem;
  /** Debug overlay toggle (key O): draws each light's visibility polygon. */
  private _debugOcclusion = false;
  private _debugOcclusionGfx: Phaser.GameObjects.Graphics | null = null;
  /** Last weapon key whose light we attached — gear swaps re-evaluate against it. */
  private _lightWeaponKey: string | null = null;
  private player!: Player;
  private combat!: CombatSystem;
  /** Turn-based core: one player action -> one enemy action each -> repeat. */
  private director!: TurnDirector;
  private effects!: EffectSystem;
  private touch?: TouchInput;
  private gameManager!: GameManager;
  /**
   * Sites (overhaul M3): the tutorial glade + the run's starting town. Built
   * in create() once the CombatSystem exists (dummies spawn through it), and
   * consulted by the terrain override, the combat safe-zone/biome seams, and
   * the respawn/portal logic below.
   */
  private siteManager?: SiteManager;

  /**
   * The world's collision truth (Milestone 6): a cached solidity query over
   * the seeded noise fields + the site structure map. A* routing, blocked
   * steps, enemy movement, light occlusion, and the minimap all read it.
   */
  private solidity!: SolidityQuery;

  /** Minimap frame throttle (~4Hz is plenty for a corner map). */
  private _minimapMs = 0;
  /** Monotonic frame stamp so the HUD skips redundant repaints. */
  private _minimapStamp = 0;
  /** Quest-target top-up throttle (Part A, §2i A4). */
  private _questTargetMs = 0;
  /** Death-beat overlay text (created in create()). */
  private deathText!: Phaser.GameObjects.Text;
  /**
   * Death-overlay action buttons (overhaul M1): explicit RESPAWN and MAIN MENU
   * choices so the death beat is a clean fork, not a blind tap. Hidden while
   * alive; the global pointerdown handler defers to them via hitTestPointer.
   */
  private deathButtons: { respawn: Phaser.GameObjects.Text; menu: Phaser.GameObjects.Text } | null = null;
  /** Chiptune SFX manager — enabled on the first user gesture, then stays on. */
  private readonly audio = new AudioManager();
  /** Biome-harshness status effects (Frost/Ember tick damage) + Warden boss driver. */
  private statusEffects?: StatusEffectSystem;
  private wardens!: WardenManager;
  /** Active Primal Warden boss, if one is currently guarding the player's biome. */
  private boss?: Boss;
  /** Last item count seen, so we can fire a pickup sound when items are added. */
  private _lastItemCount = -1;
  /** Last biome key / depth band seen, so harshness re-evaluates on transitions. */
  private _lastBiome: string | null = null;
  private _lastBand = -1;
  /** Real-ms accumulator for periodic world-clock persistence (Sleep & Wait). */
  private _clockPersistMs = 0;
  /** Sleep & Wait: active time-lapse state — the clock races to the target hour. */
  private readonly _lapse = { totalHours: 0, consumed: 0, totalMs: 0, elapsedMs: 0 };

  /**
   * Smart-targeting state (Milestone 4, §2h). `walkPath` is the remaining tile
   * path for tap-to-move (one tile consumed per player turn); `engageTarget` is
   * a tapped enemy to approach + auto-attack until it dies. Both are cancelled by
   * any manual input (D-pad/swipe/attack button) so the hero never fights the
   * player's thumb.
   */
  private walkPath: { tx: number; tz: number }[] | null = null;
  private engageTarget: Enemy | null = null;
  /** Respawn grace (ms): ignore world taps briefly after revival so the respawn
   *  tap doesn't also register as a move/target command. */
  private _respawnGraceUntil = 0;

  /** Viewport size, set once in create() and reused by the respawn callback. */
  private viewW = 0;
  private viewH = 0;
  private readonly tile = 64;

  constructor() {
    super({ key: "Game" });
  }

  preload() {}

  async create() {
    // Centered viewport; dimensions are runtime-only in this sandbox's bundled
    // types, so we read them once here and pass them to the systems.
    const size = this.viewportSize();
    this.viewW = size.w;
    this.viewH = size.h;

    // World seed (Part B, §2i B1): the whole world — biomes, lakes, rivers,
    // mountain passes, and (from B2 on) settlements and roads — is generated
    // 100% procedurally from ONE seed string. A boot-time Load Game restores
    // the save's own seed before the first noise sample is taken (legacy
    // saves without the field fall back to the historical default world —
    // the one they were generated under); every other boot is a New Game and
    // rolls a FRESH random seed, validated playable (a connected continent
    // around the tutorial glade) so a bad seed can never brick the run.
    if (peekPendingLoad()) {
      const pendingRec = SaveManager.getSave(peekPendingLoad() ?? "");
      const pendingSeed = pendingRec?.data.worldSeed;
      setWorldSeed(pendingSeed && pendingSeed.trim() ? pendingSeed : DEFAULT_WORLD_SEED);
    } else {
      ensurePlayableWorldSeed();
    }

    // Transient feedback (shake/flash/sparks). Created first and shared by both
    // the player and combat systems, so being struck fires onHit() here — which
    // shakes THIS camera each frame via the same instance. Owns only intent; it
    // is applied every frame in update().
    this.effects = new EffectSystem(this);

    // Dynamic lighting + day/night sky clock (Lighting Phase A). Created before
    // the terrain and entities so their sprites/tiles can be routed through the
    // Light2D pipeline; on Canvas renderers it degrades gracefully to an unlit
    // world with a still-ticking clock (schedules keep working).
    this.lighting = new LightingSystem(this);

    // Sleep & Wait: restore the persisted world clock (exact day + hour) so a
    // saved game resumes at the time it was saved at — but ONLY when booting
    // into a save (the title's Load Game arms the pending-load intent before
    // the scene exists). New Game must never inherit a stale clock: a fresh
    // run always begins at Day 1, 09:00. Legacy saves (no clock) simply start
    // at the default morning hour on Day 1.
    if (peekPendingLoad()) {
      const savedClock = SaveManager.loadClock();
      if (savedClock) this.lighting.setTime(savedClock.hour, savedClock.day);
    }

    // Settings (overhaul M2): the Settings screen's SFX preference is applied
    // at boot (the audio context itself resumes on the first user gesture).
    this.audio.setEnabled(getSettings().sfx);

    // Point-light registry (Lighting Phase B). Inherits the pipeline's live
    // state from LightingSystem: on Canvas renderers it keeps bookkeeping only.
    this.pointLights = new LightSourceRegistry(this, this.lighting.active);

    // Light occlusion (Lighting Phase C + Milestone 6): raycast visibility
    // against the world's solidity grid. The provider reads the shared
    // solidity query (created a little further down, once the sites exist);
    // until then — and for any tile the query hasn't described yet — the world
    // occludes nothing, so early lights stay fully visible. Deep water,
    // mountains, forests, and town walls now all block light through this one
    // seam, with zero changes to the lighting systems themselves.
    this.occlusion = new OcclusionSystem({
      tileSize: 64,
      isSolid: (x, y) => (this.solidity ? this.solidity.isSolidAtWorld(x, y) : false),
    });
    this.pointLights.setOcclusionScale((key, x, y, radius) =>
      this.occlusion.intensityScale(key, x, y, radius),
    );
    // Debug overlay (key O): outlines each light's visibility polygon, so the
    // raycaster is verifiable now and will prove out when interiors arrive.
    this.input.keyboard?.on("keydown-O", () => {
      this._debugOcclusion = !this._debugOcclusion;
      if (!this._debugOcclusion) {
        this._debugOcclusionGfx?.clear();
      }
    });

    // Shadow-mask darkness veil (Lighting Phase D): a screen-space night
    // overlay punched through by every registered light — soft gradient pools
    // for visible lights, exact visibility-polygon cut-outs for occluded ones.
    // Works on both renderers (RenderTexture.erase is WebGL/Canvas capable);
    // it simply stays hidden while the sky is bright.
    this.shadows = new ShadowMaskSystem(this, this.lighting, this.pointLights, this.occlusion);

    // Phase D schedule hook: the sky clock's phase transitions drive the
    // world's first living schedules. At night monsters hunt harder (strike
    // cooldowns shorten, packs tighten) and the Veil glow swells after dusk;
    // dawn and dusk sit in between. The same seam will later drive NPC
    // routines, merchant camping cycles, and monster spawn tables.
    this.lighting.onPhaseChange = (phase) => {
      const nightMult =
        phase === "night" ? 1.45 : phase === "dusk" || phase === "dawn" ? 1.15 : 1;
      this.combat.setNightAggression(nightMult);
      this.retintZoneGlow(this._lastBiome, phase);
      // Every phase shift persists the world clock — cheap, and it means a
      // tab closed mid-night still restores within an hour of truth.
      this.persistClock();
    };
    // Crossing midnight bumps the day count — persist that immediately too.
    this.lighting.onDayChange = () => this.persistClock();

    // Sleep & Wait system: the React Rest modal dispatches `obsidian-rest`
    // with a wait duration; the scene owns the rules (combat check, ambush
    // roll, heal, clock fast-forward) and reports the outcome back via
    // `obsidian-rest-result` so the UI can toast it. Same decoupled-event
    // pattern as the inventory toggle — the engine never imports React.
    const onRest = (e: Event) => this.handleRestEvent(e);
    window.addEventListener("obsidian-rest", onRest);
    this.events.on("destroy", () => window.removeEventListener("obsidian-rest", onRest));

    // Save/Load system (overhaul M2): the React title / save screens dispatch
    // `obsidian-save-request` (name + optional overwrite id) and
    // `obsidian-load-request` (save id). The scene owns capture (canvas
    // thumbnail + full payload) and restore (every store + entity), and reports
    // the outcome back via `obsidian-save-done` / `obsidian-load-done`. Same
    // decoupled-event pattern as the rest listener — the engine never imports React.
    const onSaveReq = (e: Event) => this.handleSaveRequest(e);
    const onLoadReq = (e: Event) => this.handleLoadRequest(e);
    window.addEventListener("obsidian-save-request", onSaveReq);
    window.addEventListener("obsidian-load-request", onLoadReq);
    this.events.on("destroy", () => {
      window.removeEventListener("obsidian-save-request", onSaveReq);
      window.removeEventListener("obsidian-load-request", onLoadReq);
    });

    // Settings (overhaul M2): live-apply preference changes made from the
    // in-game Settings screen (e.g. toggling SFX mid-run).
    const onSettingsChanged = (): void => this.audio.setEnabled(getSettings().sfx);
    window.addEventListener("obsidian-settings-changed", onSettingsChanged);
    this.events.on("destroy", () =>
      window.removeEventListener("obsidian-settings-changed", onSettingsChanged),
    );

    this.player = new Player(this, { x: 0, y: 0, effects: this.effects });
    // New runs spawn at the world origin — the tutorial glade's center (M3).
    // Loaded saves re-seat the hero through applySave() instead.
    await this.player.init({ x: 0, y: 0 });
    // The player is a world object: ambient light (and later equipment/torch
    // point lights) affect them. HUD chrome and overlays stay unlit.
    this.lighting.lightify(this.player.spriteObject);

    // Terrain paints the biome grid around the player every frame. It is a
    // plain scene-bound system (NOT a standalone Phaser.Scene — those are only
    // booted by the Phaser manager and have no display list of their own).
    this.terrain = new TerrainSystem(this);
    // Milestone 6 (§2h): one seam carries the FULL tile description (biome,
    // water depth, pass, blocking props) from the cached solidity query to
    // the renderer, so what's drawn is exactly what blocks. The query is
    // created a few lines below; this closure reads `this.solidity` live, and
    // the first paint happens in update() — after create() completes.
    this.terrain.tileDescribe = (ix, iz) =>
      this.solidity ? this.solidity.describe(ix, iz) : null;
    // Ambient light (Phase A) reaches the ground through the Light2D pipeline;
    // set once here, consumed by every tile the terrain system paints.
    if (this.lighting.active) this.terrain.tilePipeline = "Light2D";

    // Drive the combat loop every frame (enemy chase/strike/reap/loot). The
    // kill hook fires the hit flourish and feeds the slain flavor to the quest
    // system (M3b — "cull the rats" and future kill objectives).
    this.combat = new CombatSystem(this, this.player, this.effects, (enemy) => {
      if (this.audio.enabled) this.audio.onSfx("hit");
      getQuestSystem().notifyKill(enemy.getFlavorKey());
    });
    // XP is banked by the combat system on every kill; a level-up fires this
    // flourish (the XP itself needs no scene-side handling).
    this.combat.onLevelUp = (levels) => this.levelUpFeedback(levels);
    // Every freshly spawned enemy joins the lit world (no-op on Canvas fallback)
    // and, if its flavor glows, gets a tracked eye-light attached; despawns
    // detach it again so no light outlives its owner.
    this.combat.onSpawn = (enemy) => {
      this.lighting.lightify(enemy.spriteObject);
      this.attachEnemyLights(enemy);
    };
    this.combat.onDespawn = (enemy) => this.detachEnemyLights(enemy);
    // A knocked-down training dummy resets in place (no loot/XP/quest credit)
    // — the floating cue names it so the reset reads as tutorial mechanics,
    // not as a phantom kill or a broken prop.
    this.combat.onDummyReset = (enemy) => this.dummyResetFeedback(enemy);

    // Sites (overhaul M3): the tutorial glade + this run's starting town, plus
    // (Part B §2i B2) this world's settlements — derived deterministically from
    // the active world seed (locked at the top of create()) + the home town's
    // tile, so saves never carry them: they re-derive exactly on every restore.
    // Built after combat exists (the practice dummies spawn through it) and
    // BEFORE the first encounter spawn, so the safe-zone predicate already
    // suppresses packs on the glade, in town, and in every settlement.
    const gm = getInstance();
    this.gameManager = gm;
    const town = getTownState().ensureTown();
    // BOOT HARDENING (FLOOR 0 crash fix): world generation, site building,
    // road routing, and the first encounter spawn are the only blocks between
    // "systems exist" and "bindings run" (touch/keyboard/minimap further
    // down). A throw in any of them used to abort create() before those
    // bindings — the update() guard then no-oped forever and New Game booted
    // into a black, unresponsive scene (the PROJECT.md create()-abort class of
    // bug). Every block below now fails soft: the run continues on the
    // tutorial glade with whichever subsystems survived, and the failure is
    // logged for diagnosis instead of bricking the boot.
    let settlements: Settlement[] = [];
    try {
      settlements = generateSettlements({ tx: town.tx, tz: town.tz });
      // Farm plans ride alongside the sites: the home town's ring is keyed
      // "town" (it is not re-placed by generateSettlements — townState owns
      // it), every generated settlement's ring is keyed by its id.
      const farmPlans = generateFarmPlans(settlements, { tx: town.tx, tz: town.tz });
      const sites = [
        ...generateSites(town, town.name, farmPlans.get("town")),
        ...settlements.map((s) => makeSettlementSite(s, farmPlans.get(s.id))),
      ];
      const siteManager = new SiteManager(this, sites, {
        combat: this.combat,
        pointLights: this.pointLights,
        lighting: this.lighting,
        onPortalStep: () => this.travelToTown(),
        invalidateLight: (key) => this.occlusion?.invalidate(key),
      });
      this.siteManager = siteManager;
      // The combat system consults the sites for two seams: safe ground fields
      // no encounters, and site ground wins over the noise biome (so a town
      // sitting on Veil-colored noise never spawns horrors or ticks harshness).
      // Both queries read the site LIST (constructor data), never the built
      // visuals — so they stay valid even if a build step fails below.
      this.combat.setSafeZoneCheck((x, y) => siteManager.isSafe(x, y));
      this.combat.setBiomeOverride((x, y) => siteManager.biomeAt(x, y));
    } catch (err) {
      console.error("[GameScene] site generation failed — continuing without sites", err);
      this.siteManager = undefined;
      this.combat.setSafeZoneCheck(() => false);
      this.combat.setBiomeOverride(() => null);
    }
    // Build is deliberately OUTSIDE the wiring catch above (playtest fix):
    // tearing the manager down on a build failure dropped the yard's
    // dry-ground override — the portal rendered on raw water noise — AND
    // re-enabled encounters right next to the player, both from one partial
    // throw. The overrides read constructor data and must survive; a partial
    // build now means missing visuals at worst, never a broken world
    // contract (SiteManager.build itself isolates per-site failures).
    try {
      await this.siteManager?.build();
    } catch (err) {
      console.error("[GameScene] site build failed — site ground/safe zones stay wired", err);
    }

    // Milestone 6 (§2h): the world's collision truth. One cached solidity
    // query over the seeded noise fields (deep water, mountains + passes,
    // rivers + fords, blocking props) plus the site structure map (fences,
    // house walls, wells). Everything that needs to know "can I stand here"
    // reads this: A* tap-to-move, blocked steps, enemy movement, light
    // occlusion, spawn placement, and the minimap.
    // Part B §2i B2: the road network routes FIRST on the PRE-road world
    // (structures only — roads never alter walkability, so routing on the raw
    // world is exactly right), then the scene's query is re-keyed WITH the
    // painted road surfaces. The swap is paint-only: movement, occlusion, and
    // steps see the same world they did before the roads existed.
    // wireRoadNetwork itself guarantees `this.solidity` (on a routing failure
    // it falls back to the structure-only query), so no reader is ever left
    // without a collision truth.
    this.wireRoadNetwork(settlements, { tx: town.tx, tz: town.tz });
    // The combat system refuses to spawn packs on blockers and steps its foes
    // around them (same seam the safe-zone + biome overrides use). Optional
    // chaining: even a failed wiring must never throw mid-encounter.
    this.combat.setSolidityCheck((x, y) => this.solidity?.isSolidAtWorld(x, y) ?? false);
    this.events.on("destroy", () => {
      this.siteManager?.destroy();
      // Drop the minimap frame so the title screen (and the next run's first
      // frame push) never show a stale patch from a torn-down world.
      getMinimapStore().reset();
    });

    try {
      await this.combat.spawnNearPlayer();
    } catch (err) {
      console.error("[GameScene] first encounter spawn failed — run starts clear", err);
    }

    // Turn loop (overhaul M1): the director owns the phase machine — the
    // player submits exactly one action per turn (step / attack / dodge /
    // wait), every living enemy then takes exactly one action, and control
    // returns. Phase changes feed the HUD turn indicator via the GameManager.
    this.director = new TurnDirector();
    this.director.onPhaseChange = (phase) => this.gameManager?.setTurn(phase);

    // Veil-corrupted zones glow: a broad, soft light pool tinted by the biome
    // the player stands in, tracking them as they walk. Re-tinted on every
    // biome transition in update(); subtle enough to read as atmosphere.
    this.retintZoneGlow(this.combat.biomeAt(this.player.x, this.player.y) ?? null, this.lighting.currentPhase);
    // Attach the starting weapon's light (if any) right away; update() keeps
    // this in sync across gear swaps.
    this.syncEquipmentLight();

    // Biome-harshness effects (Frost/Ember tick damage regardless of hit-stop) and
    // the Primal Warden driver. The warden fires onAwaken() once its biome's depth
    // threshold is reached; spawnWarden() turns that into a Boss at the player's spot.
    // Biome-harshness effects (Frost/Ember tick damage regardless of hit-stop). The
    // system only ever calls Player.takeDamage() and reports transitions via the sfx.
    this.statusEffects = new StatusEffectSystem(
      (amount) => {
        // Unexplained-death fix: only pop the flourish when damage actually
        // landed — takeDamage gates on i-frames, so a dodge-blocked tick stays
        // silent instead of lying about a hit.
        const before = this.player?.currentVitality ?? 0;
        this.player?.takeDamage(amount);
        const after = this.player?.currentVitality ?? 0;
        if (after < before) this.harshnessFeedback(before - after);
      },
      (preset) => {
        if (this.audio.enabled) this.audio.onSfx("harshness");
        // HUD badge: surface the status while it bites, clear it on exit —
        // tick damage is now a VISIBLE damage source end to end.
        this.gameManager?.setHarshness(preset ? preset.statusName : null);
      },
    );
    this.wardens = new WardenManager();
    // A Primal Warden guards each harsh biome; awaken it once its depth threshold is hit.
    this.wardens.setOnAwaken(() => {
      if (!this.boss) this.spawnWarden(this.combat.biomeAt(this.player.x, this.player.y) ?? null);
    });

    // BOOT HARDENING: the store wiring below feeds the player live stats/gear,
    // but nothing here is required for the scene to render or for camera,
    // controls, or the minimap to bind — a failure degrades stats/gear, it
    // must never abort create() before those bindings.
    try {
      // Inventory singleton — bind the LIVE player object (not a snapshot copy)
      // so consumable healing writes straight through to its vitality fields,
      // and wire the use hook: temporary buffs ride the CharacterStore (so they
      // fold into the same stat pipeline as equipment bonuses) and heals fire a
      // floating flourish.
      const inv = InventoryStore.getInstance();
      inv.setPlayerRef(this.player);
      inv.onUseConsumable = (item) => {
        const char = CharacterStore.getInstance();
        char.applyBuff(item.effect?.buff);
        const heal = item.effect?.heal ?? 0;
        if (heal > 0) this.healFeedback(heal);
      };

      // Character sheet wiring. Stats drive combat feel — melee damage, movement
      // speed, and dodge cooldown are read live from the store on every call (the
      // player holds only the reader, never the store). CON sets max vitality;
      // appearance edits re-bake the sprite so the hero in-world matches the doll.
      const char = CharacterStore.getInstance();
      this.player.setStatModifiers(() => {
        const t = char.totalStats(equipmentBonuses());
        return {
          damageBonus: meleeDamageBonus(t.derived.meleePower),
          speedMult: speedMultiplier(t.base.dex),
          dodgeCooldownMs: dodgeCooldownMs(t.base.dex),
        };
      });
      this.refreshCharacterVitality();
      // Bootstrap the role's starting kit once (items are deduped by key, so a
      // re-entry after reload simply re-grants the same gear — never duplicates).
      this.grantStartingGear();
      const unsubChar = char.onChange(() => {
        this.refreshCharacterVitality();
        // Appearance is null until the creation flow seals a choice; the player
        // keeps its built-in default bake until then.
        const look = char.currentAppearance;
        if (look) this.player.setAppearance(look);
        // Creation can happen AFTER the scene boots (first-launch overlay), so
        // re-run the bootstrap here too. It is idempotent: items dedupe by key
        // and equipping only fills empty slots.
        this.grantStartingGear();
      });
      const initialLook = char.currentAppearance;
      if (initialLook) this.player.setAppearance(initialLook);
      this.events.on("destroy", unsubChar);

      // Equip-aware visuals: feed the player a live reader of its weapon/armor so an
      // equippable item widens the attack arc and nudges movement speed without this
      // entity importing the inventory singleton. Reads the store's equipped slots on
      // each call, mapping slot keys back to their owned ItemDef templates.
      this.player.setEquipmentProvider(() => {
        const inv = InventoryStore.getInstance();
        return {
          weapon: inv.equipped.weapon ? inv.find(inv.equipped.weapon) : undefined,
          armor: inv.equipped.armor ? inv.find(inv.equipped.armor) : undefined,
        };
      });
    } catch (err) {
      console.error("[GameScene] character/inventory wiring failed — running with defaults", err);
    }

    // On-screen touch controls (Milestone 4, §2h; Part A §2i): a compact 4-way
    // D-pad (bottom-left, hideable via Settings → "Show D-pad"), swipe-to-step +
    // tap-to-target gestures across the world, and two action buttons
    // (bottom-right). The old third bag/padlock button was removed — the React
    // hotbar owns Inventory. Decoupled from movement so keyboard and touch
    // coexist on desktop; only touch drives input on mobile.
    // BOOT HARDENING: a touch-control failure must never abort create() — the
    // keyboard bindings below still bind, and update() guards every touch use.
    try {
      this.touch = new TouchInput({
        // Turn-based: a D-pad tap / hold-repeat / swipe each fire ONE step through
        // the same submitStep the keyboard uses (the director drops off-turn calls).
        step: (dx, dy) => this.submitStep(dx, dy),
        attack: () => this.submitAttack(),
        dodge: () => this.submitDodge(),
        // A world tap (open ground, not a control): route to move/engage/interact.
        worldTap: (pointer) => this.onWorldTap(pointer),
      });
      this.touch.bind(this); // attach pointer listeners to THIS scene
      // Explicit teardown (M4): drop the D-pad/button graphics + pointer listeners
      // when the scene is destroyed, mirroring the siteManager/effects cleanup so a
      // scene restart never leaks a stale control layer.
      this.events.on("destroy", () => this.touch?.destroy());
    } catch (err) {
      console.error("[GameScene] touch controls failed to bind — keyboard still active", err);
      this.touch = undefined;
    }

    // Keyboard intents (desktop): WASD/arrows step, Space/J attack,
    // Shift/K dodge, E wait. Every handler funnels through the same
    // submit* methods the touch buttons use, so both inputs share the exact
    // turn rules (and the director silently drops actions mid-resolution).
    const kb = this.input.keyboard;
    if (kb) {
      kb.on("keydown-W", () => this.submitStep(0, -1));
      kb.on("keydown-S", () => this.submitStep(0, 1));
      kb.on("keydown-A", () => this.submitStep(-1, 0));
      kb.on("keydown-D", () => this.submitStep(1, 0));
      kb.on("keydown-UP", () => this.submitStep(0, -1));
      kb.on("keydown-DOWN", () => this.submitStep(0, 1));
      kb.on("keydown-LEFT", () => this.submitStep(-1, 0));
      kb.on("keydown-RIGHT", () => this.submitStep(1, 0));
      kb.on("keydown-SPACE", () => this.submitAttack());
      kb.on("keydown-J", () => this.submitAttack());
      kb.on("keydown-SHIFT", () => this.submitDodge());
      kb.on("keydown-K", () => this.submitDodge());
      kb.on("keydown-E", () => this.submitWait());
    }

    // The scene owns respawn positioning (it knows the viewport); everything
    // else — persistence, descend-deeper, pack re-spawn — lives in GameManager.
    const margin = 64;
    const onRespawn = (): { x: number; y: number } => {
      // Site-aware respawn (overhaul M3): dying inside a site re-seats the
      // hero at that site's anchor (glade center / town gate) instead of
      // scattering them into the wild.
      const anchor = this.siteManager?.respawnAnchor(this.player.x, this.player.y);
      if (anchor) return anchor;
      let x = 0;
      let y = 0;
      for (let tries = 0; tries < 16 && Math.hypot(x - this.player.x, y - this.player.y) < this.tile * 0.5 + margin; tries++) {
        x = (Math.random() * 2 - 1) * (size.w / 2 - margin);
        y = (Math.random() * 2 - 1) * (size.h / 2 - margin);
      }
      return { x: Math.round(x), y: Math.round(y) };
    };

    // Bind the run's systems (the singleton was assigned during site setup)
    // so recordDeath() can snapshot the build.
    this.gameManager.bind(this.player, this.combat, onRespawn, InventoryStore.getInstance());

    // Death beat: the overlay offers explicit RESPAWN / MAIN MENU buttons
    // (created just below). A tap anywhere ELSE on the death screen still
    // restarts the run as a convenience. Desktop players can also click to
    // swing while alive — but ONLY non-touch pointers (touch taps belong to
    // the joystick/buttons, which ignore mouse anyway).
    this.input.on("pointerdown", (pointer: Phaser.Input.Pointer) => {
      if (this.gameManager.isGameOver) {
        // Defer to the death-overlay buttons when the tap lands on one —
        // otherwise their own handlers fire and we'd double-act.
        const hits = this.input.hitTestPointer(pointer);
        const onDeathButton = this.deathButtons
          ? hits.some((o) => o === this.deathButtons?.respawn || o === this.deathButtons?.menu)
          : false;
        if (!onDeathButton) this.respawnWithGrace();
      } else if (!pointer.wasTouch) {
        // Site objects (NPC tap zones) consume their own taps — a click on
        // one must not also swing the sword (overhaul M3).
        const onSiteObject = this.siteManager
          ? this.input.hitTestPointer(pointer).some((o) => this.siteManager?.isInteractive(o))
          : false;
        if (!onSiteObject) this.submitAttack();
      }
    });

    // Death beat overlay: shown while the player is dead, hidden once respawned.
    // Screen-space (scrollFactor 0) and re-centered in update(), so it lands
    // mid-screen no matter where in the world the player fell.
    this.deathText = this.add.text(0, 0, "YOU DIED", {
      fontFamily: "monospace",
      fontSize: "40px",
      color: "#d94f3d",
      align: "center",
    }).setOrigin(0.5).setDepth(20).setScrollFactor(0);

    // Death-overlay action buttons (overhaul M1): a clean RESPAWN / MAIN MENU
    // fork. Both are screen-space, hidden while alive, and repositioned in
    // update() beneath the "YOU DIED" banner. RESPAWN restarts the run;
    // MAIN MENU dispatches `obsidian-exit` so page.tsx tears the game down and
    // shows the title screen.
    const btnStyle = {
      fontFamily: "monospace",
      fontSize: "15px",
      color: "#e7d9c7",
      backgroundColor: "#141418",
      padding: { x: 14, y: 9 },
    };
    const respawnBtn = this.add.text(0, 0, "RESPAWN", btnStyle)
      .setOrigin(0.5).setDepth(21).setScrollFactor(0)
      .setInteractive({ useHandCursor: true })
      .setVisible(false);
    const menuBtn = this.add.text(0, 0, "MAIN MENU", btnStyle)
      .setOrigin(0.5).setDepth(21).setScrollFactor(0)
      .setInteractive({ useHandCursor: true })
      .setVisible(false);
    respawnBtn.on("pointerdown", () => { this.respawnWithGrace(); });
    menuBtn.on("pointerdown", () => {
      window.dispatchEvent(new CustomEvent("obsidian-exit"));
    });
    this.deathButtons = { respawn: respawnBtn, menu: menuBtn };

    // Title-screen boot-time load (overhaul M2): if the Load Game flow picked
    // a save before the scene existed, restore it through the same path the
    // in-game load event uses. Any other boot is a New Game: wipe the
    // GameManager's run-scoped singleton state (floor, kills, turn, clock,
    // death guard) so a fresh run can never inherit stale Day 2 / Floor 3
    // values from a previous session.
    try {
      const pendingLoad = consumePendingLoad();
      if (pendingLoad) {
        const rec = SaveManager.getSave(pendingLoad);
        if (rec) void this.applySave(rec);
      } else {
        this.gameManager.resetRunState();
      }
    } catch (err) {
      // BOOT HARDENING: a corrupt/odd save must never leave the run half-bound.
      console.error("[GameScene] boot save/load failed — starting a fresh run", err);
      try {
        this.gameManager.resetRunState();
      } catch {
        /* resetRunState itself failed — nothing left to do */
      }
    }

    // Tear down the feedback system when this scene is destroyed.
    this.events.on("destroy", () => this.effects.destroy());
  }

  update(_time: number, delta: number): void {
    // Defensive guard: if create() ever aborts early (missing subsystems),
    // update() must stay a no-op instead of throwing every frame.
    if (!this.player || !this.combat || !this.terrain || !this.gameManager || !this.director) return;

    // The turn loop ticks every frame, even during hit-stop windows: its
    // queued beats keep their deadlines so a struck player still sees the
    // enemy phase resolve on schedule (the 40ms freeze only stalls sprite
    // sync below, which is exactly the classic impact-weight read).
    this.director.update(delta);

    // Death / revival phase sync: the run ends into a frozen "dead" phase
    // (no queued actions fire), and a respawn — the GameManager revives the
    // player — snaps the loop back to the player's turn.
    if (!this.player.isAlive && this.director.getPhase() !== "dead") {
      this.director.setPhase("dead");
      this.director.clearQueue();
    } else if (this.player.isAlive && this.director.getPhase() === "dead") {
      this.director.reset();
    }

    // Entity sync + combat maintenance. Skipped during a hit-stop window
    // (see isFrozen) so impacts read as weight: sprites freeze for 45–100ms
    // while shake/flash still decay. The GameManager is the SOLE combat
    // updater (enemy sprite sync, reap, loot, XP, death transition).
    if (!this.effects.isFrozen()) {
      this.player.update(delta / 1000);
      this.gameManager.update(delta / 1000);

      // Play a pickup flourish when the inventory gains items (kill drops, etc.).
      const inv = InventoryStore.getInstance();
      if (inv.items.length > this._lastItemCount) {
        this._lastItemCount = inv.items.length;
        if (this.audio.enabled) this.audio.onSfx("pickup");
      }
    }

    // Keep the on-screen touch controls glued to the live viewport (RESIZE
    // scale mode): cheap no-op unless the dimensions actually changed. Also
    // pump the D-pad hold-to-repeat timer (Milestone 4).
    if (this.touch) {
      const vp = this.viewportSize();
      this.touch.resize(vp.w, vp.h);
      this.touch.tick(this.time.now);
    }

    // Smart-targeting (Milestone 4): consume one queued tap-to-move step or
    // engage action each time the loop hands initiative back to the player.
    this.advanceAutoActions();

    // Decay shake + fade flash overlay each frame.
    const now = (this.scene as unknown as { time?: { now: number } }).time?.now ?? 0;
    this.effects.update(now, delta / 1000);

    // Biome-harshness effects tick regardless of hit-stop, so Frost/Ember damage
    // keeps landing while the player is stunned or recovering.
    this.statusEffects?.update(delta / 1000);

    // Sky clock advances in real time — even during hit-stop or respawn beats,
    // the world keeps its own hours (Phase A hook for future NPC/monster
    // schedules via onPhaseChange).
    this.lighting.update(delta);

    // Sleep & Wait time-lapse: while a rest/wait is playing out, the sky clock
    // races ahead toward the target hour (phase/day hooks fire as boundaries
    // cross, so light, veil, aggression, and HUD all stay in sync).
    this.updateTimeLapse(delta);

    // Push the sky clock into the GameManager so the React HUD renders the
    // "Day X • HH:MM" readout + phase from its polled snapshot.
    this.gameManager.setClock(
      this.lighting.dayCount,
      this.lighting.hour,
      this.lighting.currentPhase,
    );
    // Persist the world clock periodically (~30s real time) so closing the
    // tab mid-night still restores the right hour — phase changes alone would
    // leave 12-hour gaps while night runs unbroken.
    this._clockPersistMs += delta;
    if (this._clockPersistMs >= 30_000) {
      this._clockPersistMs = 0;
      this.persistClock();
    }

    // Point lights: reposition entity-following sources, animate flicker, and
    // re-evaluate the equipped weapon's light (gear swaps take effect a frame
    // after equipping — cheap enough to poll the store's slot directly).
    this.pointLights.update(delta);
    this.syncEquipmentLight();

    // Shadow-mask veil (Phase D): the night darkness overlay, punched through
    // by every registered light's cut-out (soft pool or occlusion silhouette).
    // A cheap no-op while the sky is bright.
    this.shadows.update();

    // Phase C debug overlay (key O): trace each light's visibility polygon so
    // the raycaster is inspectable now and provably correct when towns arrive.
    if (this._debugOcclusion) this.drawOcclusionDebug();

    // Camera is ALWAYS player-centered (overhaul M1, mobile hotfix): the
    // viewport perpetually tracks the hero dead-center as they walk, step, or
    // get knocked around. scrollX/scrollY are the camera's WORLD-space view
    // origin — Phaser's Camera.preRender() recomputes worldView/midPoint from
    // them every frame (worldView.x === scrollX at zoom 1), and the render
    // matrix translates the world by exactly that offset. (The old version
    // wrote cam.x/cam.y instead — those are the SCREEN-space viewport
    // rectangle used for scissoring, which shoved the visible world into the
    // canvas's bottom-right corner and slid it off-screen as the player
    // moved.) Integer-rounded for crisp pixel art, plus the shake offsets so
    // impacts still read as feedback.
    const cam = this.cameras.main;
    const p = this.player.worldPos;
    cam.scrollX = Math.round(p.x - cam.width / 2 + this.effects.shakeX);
    cam.scrollY = Math.round(p.y - cam.height / 2 + this.effects.shakeY);

    // Re-check each harsh biome's Warden threshold every frame; a deeper descent inside
    // a Frost/Ember band awakens its guarding boss exactly once (via setOnAwaken).
    const biomeKey = this.combat.biomeAt(p.x, p.y) ?? null;
    this.wardens.onDepthReached(biomeKey, this.combat.depthBand);

    // Harshness (Frost/Ember tick damage) re-evaluates on biome OR depth-band
    // transitions; the system itself decides whether severity changed silently
    // (deeper = bites harder) or the source changed (entry flourish).
    if (biomeKey !== this._lastBiome || this.combat.depthBand !== this._lastBand) {
      this._lastBiome = biomeKey;
      this._lastBand = this.combat.depthBand;
      this.statusEffects?.onBiomeChange(biomeKey, this.combat.depthBand);
      // The Veil-zone glow re-tints to the biome just entered (Phase B),
      // and the whole world's ambient light takes on the biome's color
      // bleed (Phase D): violet wastes, warm hollows, cold reach.
      this.retintZoneGlow(biomeKey, this.lighting.currentPhase);
      this.lighting.setBiomeTint(
        biomeKey ? (BIOME_AMBIENT_TINTS[biomeKey] ?? null) : null,
      );
    }

    // Reveal terrain beneath the player each frame.
    this.terrain.renderBiomeTiles(p.x, p.y);

    // Minimap (M6, §2h): rebuild the corner-map frame at ~4Hz. The engine
    // does all the color math once per frame — the React HUD just paints
    // whatever stamp changed — so the map stays cheap on a phone.
    this._minimapMs += delta;
    if (this._minimapMs >= 250) {
      this._minimapMs = 0;
      this.pushMinimapFrame();
    }

    // Guaranteed quest-target upkeep (Part A, §2i A4): while an open kill
    // quest's targets are scarce near the hero, top them up on the walkable
    // outskirts so the minimap's gold wayfinding marker never goes dark.
    this.ensureQuestTargets(delta);

    // Sites (overhaul M3): proximity labels fade with distance, and stepping
    // onto the portal tile fires the travel callback.
    this.siteManager?.update(p);

    // Toggle the death overlay: refresh its floor readout and show while dead,
    // hide once respawned. Screen-space text, so re-center it on the viewport.
    // The RESPAWN / MAIN MENU buttons sit just beneath the banner and share the
    // same visibility gate.
    if (this.deathText) {
      const vp = this.viewportSize();
      const dead = this.gameManager.isGameOver;
      this.deathText.setPosition(vp.w / 2, vp.h * 0.42);
      this.deathText.setText("YOU DIED\nFloor " + this.gameManager.floor);
      this.deathText.setAlpha(dead ? 1 : 0);
      if (this.deathButtons) {
        const by = vp.h * 0.42 + 74;
        this.deathButtons.respawn
          .setPosition(vp.w / 2 - 72, by)
          .setVisible(dead)
          .setAlpha(dead ? 1 : 0);
        this.deathButtons.menu
          .setPosition(vp.w / 2 + 72, by)
          .setVisible(dead)
          .setAlpha(dead ? 1 : 0);
      }
    }
  }

  // --- Turn-based actions (overhaul M1, §2g) -----------------------------------
  //
  // Every input path (touch joystick flick, on-screen buttons, keyboard,
  // desktop click) funnels through these submit* methods. Each one is a
  // no-op unless the director says it's the player's turn, so mashing never
  // queues extra moves; the resolution ends with the enemy phase.

  /** One tile-step in a cardinal direction (grid-snapped by the player). */
  private submitStep(dx: number, dy: number): void {
    // Manual movement cancels any queued tap-to-move / engage command.
    this.cancelAutoActions();
    this.doStep(dx, dy);
  }

  /** The actual step (shared by manual input and auto-walk); no-op off-turn. */
  private doStep(dx: number, dy: number): void {
    if (!this.director.isPlayerTurn() || !this.player.isAlive) return;
    if (dx === 0 && dy === 0) return;
    // Milestone 6: the world has collision. A step into deep water, an
    // unpassable mountain, a river bed, a tree, or a fence is refused WITHOUT
    // consuming the turn — the hero bumps and the player simply tries another
    // direction (kind on phones, where a mis-aimed swipe costs nothing).
    const cur = worldToTile(this.player.x, this.player.y);
    if (this.solidity.isSolid(cur.tx + dx, cur.tz + dy)) {
      this.bumpFeedback(dx, dy);
      return;
    }
    this.director.setPhase("resolving");
    this.player.stepTowards(dx, dy, TURN_STEP_MS, () => {
      this.director.schedule(TURN_ENEMY_BEAT_MS, () => this.enemyPhase());
    });
  }

  /**
   * Small visual acknowledgment when a step is refused by the terrain (M6):
   * the hero leans a few pixels toward the blocker and settles back. Purely
   * cosmetic — the turn is untouched, so the next input acts immediately.
   */
  private bumpFeedback(dx: number, dy: number): void {
    const sprite = this.player.spriteObject;
    if (!sprite) return;
    const baseX = sprite.x;
    const baseY = sprite.y;
    this.tweens.add({
      targets: sprite,
      x: baseX + dx * 10,
      y: baseY + dy * 10,
      duration: 70,
      yoyo: true,
      ease: "Quad.easeOut",
    });
  }

  /**
   * Attack the best target in weapon range. QoL: the hero auto-turns to face it,
   * so thumbs and keyboards both land hits without pixel-hunting. Manual attack
   * cancels any queued tap-to-move / engage command.
   */
  private submitAttack(): void {
    this.cancelAutoActions();
    if (!this.director.isPlayerTurn() || !this.player.isAlive) return;
    this.performAttack(this.bestAttackTarget());
  }

  /**
   * Attack a specific foe (the engage target). Faces it, then resolves as melee
   * or a ranged projectile depending on the equipped weapon.
   */
  private submitAttackAt(target: Enemy): void {
    if (!this.director.isPlayerTurn() || !this.player.isAlive) return;
    this.performAttack(target);
  }

  /**
   * Resolve one attack action: face `target` (if any), then swing a melee arc or
   * fire a projectile based on the equipped weapon's `attackKind`. Hands the
   * initiative to the enemy phase once the hit lands.
   */
  private performAttack(target: Enemy | null): void {
    if (!this.director.isPlayerTurn() || !this.player.isAlive) return;
    if (target) {
      this.player.faceDirection(target.x - this.player.x, target.y - this.player.y);
    }
    const weapon = this.equippedWeapon();
    this.director.setPhase("resolving");
    if (weapon?.attackKind === "ranged" && target) {
      this.fireRangedAttack(weapon, target, () => {
        this.director.schedule(TURN_ENEMY_BEAT_MS, () => this.enemyPhase());
      });
    } else {
      this.player.playAttack(() => {
        // Damage lands at the foes' current positions; the CombatSystem's next
        // maintenance frame reaps the dead (loot, XP, death burst, despawn).
        this.player.resolveMeleeHits(this.combat.aliveEnemies());
        if (this.audio.enabled) this.audio.onSfx("attack");
        this.director.schedule(TURN_ENEMY_BEAT_MS, () => this.enemyPhase());
      });
    }
  }

  /** Dodge: hop one tile and go invulnerable through the whole enemy phase. */
  private submitDodge(): void {
    this.cancelAutoActions();
    if (!this.director.isPlayerTurn() || !this.player.isAlive) return;
    this.director.setPhase("resolving");
    this.player.dodgeHop(TURN_STEP_MS, () => {
      this.director.schedule(TURN_ENEMY_BEAT_MS, () => this.enemyPhase());
    });
  }

  /** Wait in place: forfeit the swing, hand the initiative straight over. */
  private submitWait(): void {
    this.cancelAutoActions();
    if (!this.director.isPlayerTurn() || !this.player.isAlive) return;
    this.director.setPhase("resolving");
    this.director.schedule(TURN_ENEMY_BEAT_MS, () => this.enemyPhase());
  }

  /**
   * The enemy phase: every living foe takes EXACTLY ONE action, one beat
   * after another (step / flee / strike — decided by CombatSystem.actEnemy).
   * The list is captured at phase start, so an enemy killed mid-phase simply
   * skips its action. Death anywhere in the phase freezes the loop.
   */
  private enemyPhase(): void {
    if (!this.player.isAlive) {
      this.director.setPhase("dead");
      this.director.clearQueue();
      return;
    }
    this.director.setPhase("enemies");
    const list = this.combat.aliveEnemies();
    let index = 0;
    const next = (): void => {
      if (!this.player.isAlive) {
        this.director.setPhase("dead");
        this.director.clearQueue();
        return;
      }
      if (index >= list.length) {
        this.director.setPhase("player");
        return;
      }
      const enemy = list[index++];
      this.combat.actEnemy(enemy, () => this.director.schedule(TURN_ENEMY_BEAT_MS, next));
    };
    next();
  }

  /**
   * The nearest living foe within the CURRENT weapon's range (auto-face target),
   * or null when nothing is in reach. Replaces the old fixed 144px melee check so
   * a bow/staff can fire at range while a sword still needs adjacency.
   */
  private bestAttackTarget(): Enemy | null {
    const range = this.currentAttackRange();
    let best: Enemy | null = null;
    let bestDist = Infinity;
    for (const e of this.combat.aliveEnemies()) {
      const d = Math.hypot(e.x - this.player.x, e.y - this.player.y);
      if (d <= range && d < bestDist) {
        bestDist = d;
        best = e;
      }
    }
    return best;
  }

  // --- Smart targeting (Milestone 4, §2h) --------------------------------------
  //
  // Tap-to-move and tap-enemy-engage queue a command; the loop consumes one step
  // (or one attack) each time initiative returns to the player. Any manual input
  // cancels the queue so the hero never fights the player's thumb.

  /** Drop any queued tap-to-move / engage command (called by manual input). */
  private cancelAutoActions(): void {
    this.walkPath = null;
    this.engageTarget = null;
  }

  /**
   * Respawn with a short tap-grace window (M4): on the death overlay a stray
   * tap — or the tap that killed us — would otherwise instantly restart the
   * run. We open a 450ms grace before `onWorldTap` accepts new commands.
   */
  private respawnWithGrace(): void {
    this._respawnGraceUntil = this.time.now + 450;
    void this.gameManager.respawn();
  }

  /** The equipped weapon's ItemDef (or undefined when the slot is empty). */
  private equippedWeapon(): ItemDef | undefined {
    const inv = InventoryStore.getInstance();
    return inv.equipped.weapon ? inv.find(inv.equipped.weapon) : undefined;
  }

  /** Melee reach in px (orthogonal 64 / diagonal 90 comfortably covered). */
  private get meleeReach(): number {
    return 144;
  }

  /** Ranged reach in px for bows/staves (~4.5 tiles; unlimited ammo). */
  private get rangedReach(): number {
    return 288;
  }

  /** Current weapon's effective attack range (melee reach or ranged reach). */
  private currentAttackRange(): number {
    return this.equippedWeapon()?.attackKind === "ranged" ? this.rangedReach : this.meleeReach;
  }

  /**
   * Route a world tap (released on open ground): NPC/site object first (its own
   * zone already dispatched the dialog — we just avoid double-acting), then an
   * enemy (engage), then the floor (tap-to-move).
   */
  private onWorldTap(pointer: Phaser.Input.Pointer): void {
    // Ignore taps during the death beat / respawn grace / while a modal is open.
    if (this.gameManager.isGameOver || !this.player.isAlive) return;
    if (this.time.now < this._respawnGraceUntil) return;
    if (!isWorldInputEnabled()) return;

    const wx = pointer.worldX;
    const wy = pointer.worldY;

    // 1) A site object / NPC tap zone consumed this tap (its own pointerdown
    //    fired `obsidian-interact`); don't also walk or swing.
    const onSiteObject = this.siteManager
      ? this.input.hitTestPointer(pointer).some((o) => this.siteManager?.isInteractive(o))
      : false;
    if (onSiteObject) return;

    // 2) Tap an enemy -> engage (approach + auto-attack). Generous tap radius so
    //    a near-miss on a small foe still counts.
    const target = this.enemyAtWorld(wx, wy, 44);
    if (target) {
      this.walkPath = null;
      this.engageTarget = target;
      this.advanceAutoActions(); // act now if it's already the player's turn
      return;
    }

    // 3) Tap the floor -> path-find & auto-walk there.
    this.requestWalkTo(wx, wy);
  }

  /** The nearest living enemy within `radius` px of a world point, or null. */
  private enemyAtWorld(wx: number, wy: number, radius: number): Enemy | null {
    let best: Enemy | null = null;
    let bestDist = radius;
    for (const e of this.combat.aliveEnemies()) {
      const d = Math.hypot(e.x - wx, e.y - wy);
      if (d <= bestDist) {
        bestDist = d;
        best = e;
      }
    }
    return best;
  }

  /**
   * Queue a walk to the world point (wx, wy): A* from the player's tile to the
   * tapped tile, then one tile consumed per player turn. M6: the walkability
   * probe is the world's collision truth, so paths route around deep water,
   * impassable peaks, and blocking props — and a tap on an unreachable tile
   * walks to the nearest reachable neighbour instead of doing nothing.
   */
  private requestWalkTo(wx: number, wy: number): void {
    const from = worldToTile(this.player.x, this.player.y);
    let goal = worldToTile(wx, wy);
    const walkable = (tx: number, tz: number) => this.solidity.isWalkable(tx, tz);
    if (!walkable(goal.tx, goal.tz)) {
      // Tapped something impassable (a peak, a river bend, a tree) — head for
      // the closest walkable tile within a few steps, so the tap still means
      // "walk me over there" rather than a dead button.
      const near = nearestWalkableTile(goal.tx, goal.tz, 4, walkable);
      if (!near) {
        this.engageTarget = null;
        this.walkPath = null;
        return;
      }
      goal = { tx: near.tx, tz: near.tz };
    }
    if (from.tx === goal.tx && from.tz === goal.tz) {
      this.engageTarget = null;
      this.walkPath = null;
      return;
    }
    const path = findPath(from.tx, from.tz, goal.tx, goal.tz, walkable);
    if (!path || path.length === 0) {
      // No route through the terrain — the tap is out of reach for now.
      this.engageTarget = null;
      this.walkPath = null;
      return;
    }
    this.engageTarget = null;
    this.walkPath = path;
    this.advanceAutoActions(); // act now if it's already the player's turn
  }

  /**
   * Consume ONE queued auto action when the loop hands initiative back to the
   * player: an engage step/attack takes priority, then a tap-to-move step. No-op
   * off-turn, while a modal is open, or when nothing is queued.
   */
  private advanceAutoActions(): void {
    if (!this.player.isAlive) return;
    if (!isWorldInputEnabled()) return;
    if (!this.director.isPlayerTurn()) return;

    // Engage a tapped enemy: attack when in range, otherwise close the distance.
    if (this.engageTarget) {
      if (!this.engageTarget.isAlive) {
        this.engageTarget = null;
        return;
      }
      const d = Math.hypot(this.engageTarget.x - this.player.x, this.engageTarget.y - this.player.y);
      if (d <= this.currentAttackRange()) {
        this.submitAttackAt(this.engageTarget);
      } else {
        this.stepTowardWorld(this.engageTarget.x, this.engageTarget.y);
      }
      return;
    }

    // Tap-to-move: walk the next tile of the queued path.
    if (this.walkPath && this.walkPath.length > 0) {
      this.advanceWalk();
    }
  }

  /** Take the next tile of the tap-to-move path as one step. */
  private advanceWalk(): void {
    if (!this.walkPath || this.walkPath.length === 0) return;
    const next = this.walkPath.shift()!;
    const cur = worldToTile(this.player.x, this.player.y);
    const dx = Math.sign(next.tx - cur.tx);
    const dz = Math.sign(next.tz - cur.tz);
    if (dx === 0 && dz === 0) {
      // Already standing on it (shouldn't happen) — drop the rest of the path.
      this.walkPath = null;
      return;
    }
    this.doStep(dx, dz);
  }

  /** Step one tile toward a world point (engage approach), routing around terrain. */
  private stepTowardWorld(wx: number, wy: number): void {
    // M6: the same detour probe enemies use — dominant axis, then secondary,
    // then perpendicular flanks. Returns null only when terrain boxes the
    // player in completely, in which case the turn is held (no wasted step).
    const step = this.combat.pickDetourStep(this.player.x, this.player.y, wx, wy);
    if (!step) return;
    this.doStep(step.sx, step.sy);
  }

  // --- Minimap frame (Milestone 6, §2h) -----------------------------------------

  /**
   * Rebuild one minimap frame: a 25×25 tile patch centered on the player,
   * every cell's color taken from the SAME solidity query that blocks steps
   * and routes A* — so the map never shows a walkable lie. Wayfinding markers
   * ride along: the town anchor (cyan), the tutorial portal while the hero is
   * near it (violet), and up to three nearest living quest targets (gold);
   * the HUD clamps off-patch markers to the rim as guide arrows.
   */
  private pushMinimapFrame(): void {
    if (!this.solidity) return;
    const R = 12;
    const size = R * 2 + 1;
    const pt = worldToTile(this.player.x, this.player.y);
    const colors: string[] = new Array(size * size);
    const solids: boolean[] = new Array(size * size);
    for (let dz = -R; dz <= R; dz++) {
      for (let dx = -R; dx <= R; dx++) {
        const i = (dz + R) * size + (dx + R);
        const d = this.solidity.describe(pt.tx + dx, pt.tz + dz);
        colors[i] = minimapTileColor(d);
        solids[i] = d.solid;
      }
    }
    getMinimapStore().push({
      radius: R,
      size,
      colors,
      solids,
      playerTile: pt,
      markers: this.buildMinimapMarkers(pt),
      stamp: ++this._minimapStamp,
    });
  }

  /** Portal marker stays visible this many tiles around the disc. */
  private static readonly PORTAL_MARKER_RANGE = 24;
  /** Cap on simultaneously-tracked quest-target markers. */
  private static readonly QUEST_MARKER_MAX = 3;

  /**
   * The current wayfinding markers: the town spawn anchor (cyan — the way to
   * the first village is always findable), the tutorial portal (violet — only
   * while the hero is near it, since travel is one-way and a distant portal
   * marker would promise a trip that can't be taken), and up to
   * QUEST_MARKER_MAX nearest living foes whose flavor key matches the active
   * quest's target (gold, only while the quest is open and unfinished).
   */
  private buildMinimapMarkers(pt: { tx: number; tz: number }): MinimapMarker[] {
    const markers: MinimapMarker[] = [];
    // Town anchor: the standing destination marker.
    const town = this.siteManager?.townSpawnAnchor();
    if (town) {
      const tt = worldToTile(town.x, town.y);
      markers.push({ dx: tt.tx - pt.tx, dz: tt.tz - pt.tz, label: "Town", kind: "town" });
    }
    // Tutorial portal: near the disc only (see the class doc above).
    const portal = this.siteManager?.portalTile();
    if (portal) {
      const pdx = portal.tx - pt.tx;
      const pdz = portal.tz - pt.tz;
      if (Math.max(Math.abs(pdx), Math.abs(pdz)) <= GameScene.PORTAL_MARKER_RANGE) {
        markers.push({ dx: pdx, dz: pdz, label: "Portal", kind: "portal" });
      }
    }
    // Quest targets: the nearest few living foes matching the active kill
    // quest's target key.
    const quest = getQuestSystem().view();
    if (quest && !quest.completed && quest.objective === "kill") {
      const hits: { e: Enemy; d: number }[] = [];
      for (const e of this.combat.aliveEnemies()) {
        if (e.getFlavorKey() !== quest.targetKey) continue;
        hits.push({ e, d: (e.x - this.player.x) ** 2 + (e.y - this.player.y) ** 2 });
      }
      hits.sort((a, b) => a.d - b.d);
      for (const h of hits.slice(0, GameScene.QUEST_MARKER_MAX)) {
        const et = worldToTile(h.e.x, h.e.y);
        markers.push({ dx: et.tx - pt.tx, dz: et.tz - pt.tz, label: quest.title, kind: "quest" });
      }
    }
    return markers;
  }

  /**
   * Guaranteed quest-target upkeep (Part A, §2i A4): while the active quest is
   * an unfinished kill quest, keep at least QUEST_TARGET_MIN living copies of
   * its target alive. Without this, a player who clears the local pack — or
   * starts in a region whose biome pool lacks the target — would strand the
   * gold wayfinding marker with no live target, so the rim arrow would have
   * nothing to point at. Throttled to one attempt per few seconds; each
   * attempt spawns ONE target on a walkable tile outside every safe site, at
   * least a few tiles from the hero so it never pops into the player's face.
   * `spawnAt` re-checks safety itself, so a refused spot just retries later.
   */
  private static readonly QUEST_TARGET_MIN = 3;

  private ensureQuestTargets(delta: number): void {
    // Guard the same deps the minimap relies on (all assigned in create()).
    if (!this.combat || !this.player || !this.solidity) return;
    this._questTargetMs += delta;
    if (this._questTargetMs < 4000) return;
    this._questTargetMs = 0;
    const quest = getQuestSystem().view();
    // Only open kill quests need live targets (collect quests track items).
    if (!quest || quest.completed || quest.objective !== "kill") return;
    const targetKey = quest.targetKey;
    // Enough live targets already? Leave the world alone.
    let live = 0;
    for (const e of this.combat.aliveEnemies()) {
      if (e.getFlavorKey() === targetKey) live++;
    }
    if (live >= GameScene.QUEST_TARGET_MIN) return;
    // Ring of candidate spots around the hero: 6–14 tiles out — reachable on
    // foot, far enough to read as an expedition. Reject solid tiles and
    // anything inside a safe site (the town's own grounds stay rat-free).
    for (let attempt = 0; attempt < 28; attempt++) {
      const angle = Math.random() * Math.PI * 2;
      const distTiles = 6 + Math.floor(Math.random() * 9);
      const x = this.player.x + Math.cos(angle) * distTiles * TILE;
      const y = this.player.y + Math.sin(angle) * distTiles * TILE;
      if (this.solidity.isSolidAtWorld(x, y)) continue;
      if (this.siteManager?.isSafe(x, y)) continue;
      // Fire-and-forget: placement bakes a texture asynchronously; a refused
      // spot simply retries on the next throttle window.
      void this.combat.spawnAt(targetKey, x, y).catch(() => null);
      return;
    }
  }

  // --- Ranged projectiles (Milestone 4, §2h) ------------------------------------

  /**
   * Fire the equipped ranged weapon at `target`: a tweened glowing projectile
   * whose damage is Range Power + the weapon's attack (unlimited ammo). On
   * impact the target takes the hit; lightning bolts additionally chain to a
   * nearby foe. `onDone` runs after the shot resolves (the scene then hands the
   * initiative to the enemy phase).
   */
  private fireRangedAttack(weapon: ItemDef, target: Enemy, onDone: () => void): void {
    const flavor: ProjectileFlavor = weapon.projectile ?? { kind: "magic", color: 0xffffff };
    const t = CharacterStore.getInstance().totalStats(equipmentBonuses());
    const dmg = Math.max(1, 1 + rangedDamageBonus(t.derived.rangedPower) + (weapon.stats?.attack ?? 0));
    if (this.audio.enabled) this.audio.onSfx("attack");
    this.spawnProjectile(this.player.x, this.player.y, target, flavor, dmg, onDone);
  }

  /**
   * Tween a projectile from (fx, fy) to `target`; on arrival apply `dmg` to the
   * target (if still alive), chain lightning to a nearby foe, and fire `onHit`.
   */
  private spawnProjectile(
    fx: number,
    fy: number,
    target: Enemy,
    flavor: ProjectileFlavor,
    dmg: number,
    onHit: () => void,
  ): void {
    const g = this.add.graphics().setDepth(12);
    const speed = flavor.speed ?? 560;
    const proj = { x: fx, y: fy };
    const dur = Math.max(70, (Math.hypot(target.x - fx, target.y - fy) / speed) * 1000);
    this.tweens.add({
      targets: proj,
      x: target.x,
      y: target.y,
      duration: dur,
      ease: "Linear",
      onUpdate: () => {
        g.clear();
        this.drawProjectile(g, proj.x, proj.y, flavor);
      },
      onComplete: () => {
        g.destroy();
        if (target.isAlive) target.takeDamage(dmg);
        if (flavor.kind === "lightning") {
          this.chainLightning(target, flavor, Math.max(1, Math.floor(dmg / 2)));
        }
        onHit();
      },
    });
  }

  /** Chain-lightning after-effect: arc to the nearest other foe for `dmg`. */
  private chainLightning(primary: Enemy, flavor: ProjectileFlavor, dmg: number): void {
    let best: Enemy | null = null;
    let bestDist = 160; // chain reach in px (~2.5 tiles)
    for (const e of this.combat.aliveEnemies()) {
      if (e === primary || !e.isAlive) continue;
      const d = Math.hypot(e.x - primary.x, e.y - primary.y);
      if (d <= bestDist) {
        bestDist = d;
        best = e;
      }
    }
    if (!best) return;
    this.drawLightningArc(primary.x, primary.y, best.x, best.y, flavor.color);
    best.takeDamage(dmg);
  }

  /** Draw one glowing projectile core + halo. */
  private drawProjectile(g: Phaser.GameObjects.Graphics, x: number, y: number, flavor: ProjectileFlavor): void {
    const c = flavor.color;
    g.fillStyle(c, 0.22);
    g.fillCircle(x, y, 8);
    g.fillStyle(c, 0.95);
    g.fillCircle(x, y, flavor.kind === "arrow" ? 3 : 4.5);
    g.lineStyle(1, 0xffffff, 0.5);
    g.strokeCircle(x, y, flavor.kind === "arrow" ? 3 : 4.5);
  }

  /** A jagged, fading lightning arc between two world points. */
  private drawLightningArc(x1: number, y1: number, x2: number, y2: number, color: number): void {
    const g = this.add.graphics().setDepth(12);
    const segs = 6;
    const pts: { x: number; y: number }[] = [];
    const nx = -(y2 - y1);
    const ny = x2 - x1;
    const len = Math.hypot(nx, ny) || 1;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const jitter = i === 0 || i === segs ? 0 : (Math.random() - 0.5) * 14;
      pts.push({
        x: x1 + (x2 - x1) * t + (nx / len) * jitter,
        y: y1 + (y2 - y1) * t + (ny / len) * jitter,
      });
    }
    g.lineStyle(2, color, 0.9);
    g.beginPath();
    g.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
    g.strokePath();
    this.tweens.add({ targets: g, alpha: 0, duration: 160, onComplete: () => g.destroy() });
  }

  // --- Dynamic point lights (Lighting Phase B) --------------------------------

  /**
   * Attach a flavor's glowing-eye light if it has one. The light tracks the
   * enemy's live position each frame via `follows`, so it stays glued through
   * chases and despawns cleanly via the CombatSystem's onDespawn hook.
   */
  private attachEnemyLights(enemy: Enemy): void {
    const def = enemy.eyeLightDef;
    if (!def) return;
    this.pointLights.attach(`enemy:${enemy.id}`, {
      radius: def.radius,
      color: def.color,
      intensity: def.intensity ?? 0.8,
      follows: () => ({ x: enemy.x, y: enemy.y }),
    });
  }

  /** Detach an enemy's eye-light (fired on death AND on pack clear). */
  private detachEnemyLights(enemy: Enemy): void {
    this.pointLights.detach(`enemy:${enemy.id}`);
    // Enemy ids are monotonically increasing — drop the raycast cache entry
    // too so a long run doesn't accumulate stale per-enemy results.
    this.occlusion?.invalidate(`enemy:${enemy.id}`);
  }

  /**
   * Keep the player's equipment light in sync with the weapon slot. Polls the
   * inventory's equipped-weapon key (a plain property read); when it changes,
   * re-attaches the new weapon's `light` def or detaches it. Fire-swords,
   * staves, and the Wanderer's Torch glow; plain steel does not.
   */
  private syncEquipmentLight(): void {
    const inv = InventoryStore.getInstance();
    const key = inv.equipped.weapon;
    if (key === this._lightWeaponKey) return;
    this._lightWeaponKey = key;
    const def = key ? ITEMS[key] : undefined;
    if (!def?.light) {
      this.pointLights.detach("player:light");
      return;
    }
    const l = def.light;
    this.pointLights.attach("player:light", {
      radius: l.radius,
      color: l.color,
      intensity: l.intensity ?? 1,
      flicker: l.flicker,
      follows: () => {
        const p = this.player?.worldPos;
        return p ? { x: p.x, y: p.y } : null;
      },
    });
  }

  /**
   * Veil-corrupted zone glow — DISABLED (fix: washed-out daylight).
   *
   * This used to glue a 260–300px additive light pool to the player in EVERY
   * biome (violet wastes / ember hollows / frostreach / town hearth), which
   * washed out the daylight terrain and the hero sprite and read as a bright
   * radial halo around the character. The halo is gone: the method now only
   * detaches the legacy `zone:glow` key (idempotent — a no-op when nothing is
   * attached) and never re-attaches. Equipment torches (`player:light`) and
   * enemy eye-lights are separate and untouched.
   */
  private retintZoneGlow(_biomeKey: string | null, _phase: DayPhase | null = null): void {
    this.pointLights?.detach("zone:glow");
  }

  /**
   * Phase C debug overlay: outline every registered light's visibility
   * polygon (the raycast silhouette against world solidity). Blocked lights
   * show a cut-out shape; fully visible ones show a plain circle. Toggled
   * with the O key — never enabled in normal play.
   */
  private drawOcclusionDebug(): void {
    if (!this._debugOcclusionGfx) {
      this._debugOcclusionGfx = this.add
        .graphics()
        .setDepth(50)
        .setScrollFactor(1); // world-space overlay; camera moves with it
    }
    const g = this._debugOcclusionGfx;
    g.clear();
    g.lineStyle(1, 0x7dd3fc, 0.8); // frost-blue trace — readable on any biome

    this.pointLights.forEachSource((key, x, y, radius) => {
      const vis = this.occlusion.compute(key, x, y, radius);
      if (vis.polygon.length > 0) {
        // Occluded: stroke the visibility polygon (light silhouette).
        g.beginPath();
        g.moveTo(vis.polygon[0].x, vis.polygon[0].y);
        for (let i = 1; i < vis.polygon.length; i++) {
          g.lineTo(vis.polygon[i].x, vis.polygon[i].y);
        }
        g.closePath();
        g.strokePath();
      } else {
        // Fully visible: plain reach circle.
        g.strokeCircle(x, y, radius);
      }
      // Small center dot so the light origin is unmistakable.
      g.fillStyle(0x7dd3fc, 0.9);
      g.fillCircle(x, y, 2);
    });
  }

  /** Spawn a Primal Warden boss at the player's position for its guarding biome. */
  private async spawnWarden(biomeKey: string | null): Promise<void> {
    const w = this.wardens.wardenFor(biomeKey);
    if (!w) return;
    // Stub stats — replace with per-warden tuning once visuals/attacks are fleshed out.
    const def: BossDef = { maxVitality: 200, damage: 34, name: w.name };
    this.boss = new Boss(this, def);
    await this.boss.init({ x: this.player.x, y: this.player.y });
    // Contact damage + flourish when the Warden strikes.
    this.boss.setAttackCallback(() => {
      if (this.player) this.player.takeDamage(def.damage);
      if (this.audio.enabled) this.audio.onSfx("boss_hit");
    });
    this.boss.setTarget(this.player);
    // Claim the fragment + fire a flourish when it falls. Capture coords up front:
    // `this.boss` may be reassigned/undefined by the time the callback fires.
    const bx = this.boss.x;
    const by = this.boss.y - 60;
    this.boss.setOnDeath(() => {
      const t = this.add.text(bx, by, "OBSIDIAN FRAGMENT", {
        fontFamily: "monospace",
        color: "#ffd166",
        fontSize: "24px",
      }).setOrigin(0.5).setDepth(6);
      if (this.audio.enabled) this.audio.onSfx("fragment");
    });
  }

  /** Floating "+n" flourish at the player for a consumable use. */
  private healFeedback(amount: number): void {
    if (!this.player || amount <= 0) return;
    const t = this.add.text(this.player.x, this.player.y - 24, `+${amount}`, {
      fontFamily: "monospace",
      fontSize: "30px",
      color: "#3fb950",
    }).setOrigin(0.5).setDepth(12);
    t.setAlpha(1);
    this.tweens.add({ targets: t, y: this.player.y - 48, alpha: 0, duration: 600, onComplete: () => t.destroy() });
  }

  /**
   * Floating cue when a training dummy is knocked down and resets (playtest
   * fix): the dummy pays no loot/XP/quest credit — it just stands back up.
   * Naming the reset keeps practice swings from reading as wasted effort.
   */
  private dummyResetFeedback(enemy: Enemy): void {
    const t = this.add.text(enemy.x, enemy.y - 28, "the dummy resets", {
      fontFamily: "monospace",
      fontSize: "13px",
      color: "#b99a5f",
    }).setOrigin(0.5).setDepth(12);
    this.tweens.add({ targets: t, y: enemy.y - 52, alpha: 0, duration: 750, onComplete: () => t.destroy() });
  }

  /**
   * Floating "-n" flourish for a biome-harshness tick (unexplained-death fix).
   * Frost/Ember damage used to land with only the generic hit flash — easy to
   * miss, easy to die to without seeing why. Each landed tick now pops its own
   * number (cold blue for Frostbite, ember orange for Heatstroke) so the damage
   * source is always on screen.
   */
  private harshnessFeedback(amount: number): void {
    if (!this.player || amount <= 0) return;
    const frosty = this.statusEffects?.activeKey === "Frostbite";
    const t = this.add.text(this.player.x, this.player.y - 24, `-${amount}`, {
      fontFamily: "monospace",
      fontSize: "22px",
      color: frosty ? "#9fd8ff" : "#e0785a",
    }).setOrigin(0.5).setDepth(12);
    t.setAlpha(1);
    this.tweens.add({ targets: t, y: this.player.y - 44, alpha: 0, duration: 550, onComplete: () => t.destroy() });
  }

  // --- Part B §2i B2: settlements + road network -------------------------------

  /**
   * Route the road network for the given settlements against the CURRENT site
   * structure map (PRE-road walkability — roads never alter walkability, so
   * routing on the raw world is exactly right), then re-key the scene's
   * solidity query WITH the painted road surfaces. The swap is paint-only:
   * every dynamic reader (terrain, occlusion, steps, combat, minimap) picks
   * the new query up through its live `this.solidity` closure.
   */
  private wireRoadNetwork(
    settlements: Settlement[],
    town: { tx: number; tz: number },
  ): void {
    const siteEnv = {
      siteBiome: (tx: number, tz: number) => this.siteManager?.biomeAtTile(tx, tz) ?? null,
      siteSolid: (tx: number, tz: number) => this.siteManager?.isSolidTile(tx, tz) ?? false,
    };
    // Routing query: structures only, NO road info — roads are painted after
    // routing and must never influence the routing that created them.
    const routingQuery = createSolidityQuery(siteEnv);
    // BOOT HARDENING: a routing failure must never leave the scene without a
    // collision truth — fall back to the structure-only query (no roads
    // painted) so steps, spawns, occlusion, and the minimap all keep working.
    let queryEnv: SolidityEnv = siteEnv;
    try {
      const network = buildRoadNetwork(
        settlements,
        town,
        (tx, tz) => routingQuery.isWalkable(tx, tz),
      );
      // Final query: the same world WITH the road surfaces wired in.
      queryEnv = { ...siteEnv, roadAt: network.roadAt };
    } catch (err) {
      console.error("[GameScene] road routing failed — painting no roads this run", err);
    }
    this.solidity = createSolidityQuery(queryEnv);
    // Terrain repaints from the new truth (the road surfaces are new pixels).
    this.terrain?.invalidate();
  }

  /**
   * Re-derive the whole site list (tutorial + town + this world's settlements)
   * and the road network for a town under the CURRENT world seed, rebuild the
   * site manager on it, and re-key the solidity query. Settlements never ride
   * in the save payload — they re-derive from seed + town tile, so a restore
   * always rebuilds the exact world it was saved in.
   */
  private async rebuildWorldForTown(town: TownSnapshot): Promise<void> {
    const settlements = generateSettlements({ tx: town.tx, tz: town.tz });
    const farmPlans = generateFarmPlans(settlements, { tx: town.tx, tz: town.tz });
    const sites = [
      ...generateSites(town, town.name, farmPlans.get("town")),
      ...settlements.map((s) => makeSettlementSite(s, farmPlans.get(s.id))),
    ];
    await this.siteManager?.rebuild(sites);
    this.wireRoadNetwork(settlements, { tx: town.tx, tz: town.tz });
  }

  /**
   * Portal travel (overhaul M3): the tutorial gate carries the hero to their
   * starting town. A violet flash covers the cut; the camera snap-follows the
   * player every frame, so re-seating them just inside the town's south gate
   * is all the travel machinery needs. (One-way in M3a — the walk back through
   * the wild is part of the journey; a town-to-town network arrives later.)
   */
  private travelToTown(): void {
    if (!this.player || !this.siteManager) return;
    const anchor = this.siteManager.townSpawnAnchor();
    if (!anchor) return;
    this.cameras.main.flash(280, 138, 92, 246); // violet shimmer
    this.player.moveTo(anchor.x, anchor.y);
    if (this.audio.enabled) this.audio.onSfx("fragment"); // reuse the reward chime
    // Arrival orientation: once the flash settles, point the newcomer at the
    // first quest — the portal drops them at the gate with no context.
    this.time.delayedCall(320, () => this.arrivalFeedback());
  }

  /**
   * Floating "find the quest-giver" flourish after portal arrival in town:
   * gold, readable, and gone in a couple of seconds — orientation, not noise.
   */
  private arrivalFeedback(): void {
    if (!this.player) return;
    const t = this.add
      .text(this.player.x, this.player.y - 30, "Find Elder Rowan — the gold '!'", {
        fontFamily: "monospace",
        fontSize: "14px",
        color: "#ffd166",
        backgroundColor: "rgba(10,10,14,0.72)",
        padding: { x: 6, y: 4 },
      })
      .setOrigin(0.5, 1)
      .setDepth(12);
    this.tweens.add({
      targets: t,
      y: this.player.y - 62,
      alpha: 0,
      delay: 1600,
      duration: 1200,
      onComplete: () => t.destroy(),
    });
  }

  // --- Sleep & Wait (classic RPG rest system) ---------------------------------

  /** Write the current sky clock (exact day + hour) into the save. */
  private persistClock(): void {
    SaveManager.saveClock({ day: this.lighting.dayCount, hour: this.lighting.hour });
  }

  /**
   * Begin the Sleep & Wait time-lapse: instead of snapping the clock to the
   * target hour, the sky races there over a couple of real seconds so the
   * player watches day turn to night (or night to dawn) as they wait.
   */
  private startTimeLapse(hours: number): void {
    this._lapse.totalHours = hours;
    this._lapse.consumed = 0;
    // ~120ms of real time per game hour, clamped so a 1h wait still reads as
    // a motion and a 24h wait doesn't drag on forever.
    this._lapse.totalMs = Phaser.Math.Clamp(hours * 120, 800, 3000);
    this._lapse.elapsedMs = 0;
  }

  /**
   * Advance the active time-lapse by `deltaMs` of real time. Feeds fractional
   * hours into LightingSystem.advanceHours(), which fires the phase/day hooks
   * exactly as a normal fast-forward would — only spread across frames.
   */
  private updateTimeLapse(deltaMs: number): void {
    const l = this._lapse;
    if (l.totalHours <= 0 || l.consumed >= l.totalHours) return;
    l.elapsedMs = Math.min(l.totalMs, l.elapsedMs + deltaMs);
    const target = l.totalHours * (l.elapsedMs / l.totalMs);
    const step = target - l.consumed;
    l.consumed = target;
    if (step > 0) this.lighting.advanceHours(step);
  }

  /**
   * Handle a rest/wait request from the React Rest modal (`obsidian-rest`
   * event, detail `{ hours }`). The rules live in restSystem.ts; this is the
   * scene's slice of the payoff:
   *
   * 1. **Combat check** — refuse while any hostile enemy is alive.
   * 2. **Ambush roll** — Veil-corrupted ground can interrupt the rest and
   *    spawn ambushers at the player's position.
   * 3. **Clock time-lapse** — the sky races to the target hour over a few
   *    real seconds; `advanceHours()` fires onPhaseChange/onDayChange as it
   *    crosses boundaries, so the ambient light, shadow veil, night
   *    aggression, and zone glow all sync while the hours fly by.
   * 4. **Heal** — night sleep recovers far faster than a daytime wait (the
   *    window's night fraction blends the two rates).
   *
   * The outcome is reported back via `obsidian-rest-result` for the UI toast.
   */
  private handleRestEvent(e: Event): void {
    if (!this.combat || !this.player) return;
    const hours = Number((e as CustomEvent).detail?.hours);
    if (!Number.isFinite(hours) || hours <= 0 || hours > 24) return;

    // 1. Combat check: no resting with hostiles alive.
    if (!canRest(this.combat.aliveCount)) {
      window.dispatchEvent(
        new CustomEvent("obsidian-rest-result", {
          detail: { ok: false, reason: CANNOT_REST_MESSAGE },
        }),
      );
      return;
    }

    // 2. Ambush interrupt: dangerous (Veil-corrupted) biomes bite back.
    const biome = this.combat.biomeAt(this.player.x, this.player.y) ?? null;
    if (Math.random() < restAmbushChance(biome)) {
      const count = 1 + Math.floor(Math.random() * 2);
      void this.combat.spawnAmbushers(count);
      this.ambushFeedback();
      if (this.audio.enabled) this.audio.onSfx("harshness");
      window.dispatchEvent(
        new CustomEvent("obsidian-rest-result", {
          detail: { ok: false, reason: "Ambushed! Your rest is interrupted." },
        }),
      );
      return;
    }

    // 3. Start the time-lapse — the sky clock races from the current hour to
    //    the target over a couple of real seconds (onPhaseChange/onDayChange
    //    fire as boundaries cross, so lighting, veil, aggression, and the HUD
    //    clock all stay in sync while the hours fly by).
    const startHour = this.lighting.hour;
    const nightFrac = nightFractionOfWindow(startHour, hours);
    this.startTimeLapse(hours);
    this.persistClock();

    // 4. Heal — blended day-wait trickle vs night-sleep rate.
    const healed = restHealFor(hours, nightFrac);
    this.player.currentVitality = Math.min(
      this.player.maxVitality,
      this.player.currentVitality + healed,
    );
    this.restFeedback(hours, nightFrac > 0.5, healed);

    window.dispatchEvent(
      new CustomEvent("obsidian-rest-result", {
        detail: {
          ok: true,
          hours,
          healed: Math.round(healed * 10) / 10,
          slept: nightFrac > 0.5,
        },
      }),
    );
  }

  // ---------------------------------------------------------------------
  // Save/Load (overhaul M2) — the scene owns capture + restore. The React
  // title / save screens dispatch `obsidian-save-request` (name + optional
  // overwriteId) and `obsidian-load-request` (save id); the scene serializes
  // or rebuilds the world and reports back via `obsidian-save-done` /
  // `obsidian-load-done`. Same decoupled-event pattern as Rest.
  // ---------------------------------------------------------------------

  /**
   * Downscale the live canvas into a small JPEG data-URL thumbnail. Works on
   * both renderers (it just samples the visible canvas) and returns null
   * rather than throwing if capture is unsupported.
   */
  private captureThumbnail(): string | null {
    try {
      const src = this.game.canvas as HTMLCanvasElement;
      if (!src || src.width === 0 || src.height === 0) return null;
      const c = document.createElement("canvas");
      const w = 192;
      const h = Math.max(1, Math.round((src.height / src.width) * w));
      c.width = w;
      c.height = h;
      const ctx = c.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(src, 0, 0, w, h);
      return c.toDataURL("image/jpeg", 0.72);
    } catch {
      return null; // tainted canvas or capture unsupported — non-fatal
    }
  }

  /** `obsidian-save-request` handler: capture the run into a named slot. */
  private handleSaveRequest(e: Event): void {
    if (!this.player || !this.combat || !this.lighting || !this.gameManager) return;
    const detail = ((e as CustomEvent).detail ?? {}) as { name?: string; overwriteId?: string | null };
    const payload: SavePayload = {
      version: 1,
      character: CharacterStore.getInstance().exportPayload(),
      inventory: InventoryStore.getInstance().exportPayload(),
      floor: this.gameManager.floor,
      kills: this.combat.getKills(),
      vitality: this.player.currentVitality,
      maxVitality: this.player.maxVitality,
      x: this.player.x,
      y: this.player.y,
      clock: { day: this.lighting.dayCount, hour: this.lighting.hour },
      // Overhaul M3: the run's starting town travels with the save.
      site: getTownState().snapshot(),
      // Overhaul M3b: the active quest (one slot) travels with the save.
      quest: getQuestSystem().exportPayload(),
      // Part A (§2i A4): the full quest registry (journal) travels too —
      // additive field; pre-A4 saves simply lack it and restore the slot.
      questRegistry: getQuestSystem().exportRegistryPayload(),
      // Part B (§2i B1): the world seed this run was generated from —
      // restoring the save re-keys every noise field to it.
      worldSeed: getWorldSeed(),
    };
    const thumbnail = this.captureThumbnail();
    const rec = detail.overwriteId
      ? SaveManager.overwriteSave(detail.overwriteId, payload, thumbnail)
      : SaveManager.createSave(detail.name ?? "Untitled", payload, thumbnail);
    window.dispatchEvent(
      new CustomEvent("obsidian-save-done", {
        detail: { ok: !!rec, id: rec?.id ?? null, name: rec?.name ?? null },
      }),
    );
  }

  /** `obsidian-load-request` handler: restore a named slot into the live run. */
  private async handleLoadRequest(e: Event): Promise<void> {
    const detail = ((e as CustomEvent).detail ?? {}) as { id?: string };
    const rec = detail.id ? SaveManager.getSave(detail.id) : null;
    if (!rec) {
      window.dispatchEvent(
        new CustomEvent("obsidian-load-done", { detail: { ok: false, id: detail.id ?? null } }),
      );
      return;
    }
    await this.applySave(rec);
    window.dispatchEvent(
      new CustomEvent("obsidian-load-done", { detail: { ok: true, id: rec.id } }),
    );
  }

  /**
   * The single restore path shared by the in-game load event and the
   * Title-Screen boot-time load (via the pending-load intent): every store,
   * the run state, the player, the exact world clock, and a fresh enemy pack
   * at the restored position. Terrain is deterministic from the world seed,
   * so the saved position re-seats on the same tile it was saved on.
   */
  private async applySave(rec: SaveSlotRecord): Promise<void> {
    if (!this.player || !this.combat || !this.lighting || !this.gameManager || !this.director) return;
    const d = rec.data;
    // World seed (Part B, §2i B1): re-key every noise field to the saved
    // world BEFORE anything samples it — terrain, sites, solidity, and the
    // re-seat below must all describe THAT world. Pre-B1 saves (no field)
    // restore the historical default world, the one they were generated
    // under. A seed change repaints everything: drop the memoized solidity
    // answers and force terrain + minimap repaints from the new truth.
    const savedSeed = d.worldSeed && d.worldSeed.trim() ? d.worldSeed : DEFAULT_WORLD_SEED;
    const seedChanged = savedSeed !== getWorldSeed();
    if (seedChanged) {
      setWorldSeed(savedSeed);
      this.solidity?.clearCache();
      this.terrain?.invalidate();
    }
    // Stores first — the character payload re-bakes the sprite and re-applies
    // stats through the scene's onChange hook; the inventory replaces the
    // owned list + paper-doll slots wholesale.
    CharacterStore.getInstance().applyPayload(d.character);
    InventoryStore.getInstance().applyPayload(d.inventory);
    // Run state.
    this.gameManager.floor = Math.max(0, Math.floor(d.floor ?? 0));
    this.combat.floor = this.gameManager.floor;
    this.combat.setKills(d.kills ?? 0);
    // Quest state (overhaul M3b; Part A §2i A4): restore the quest registry
    // when the save carries one; otherwise fall back to the legacy single
    // slot (a save from before M3b carries neither — that clears the journal).
    if (d.questRegistry) {
      getQuestSystem().applyRegistryPayload(d.questRegistry);
    } else {
      getQuestSystem().applyPayload(d.quest);
    }
    // Site state (overhaul M3 + Part B §2i B2): a save carries its town.
    // Restore it, and rebuild the WHOLE world (sites + settlements + roads)
    // whenever the town changed OR the seed changed — settlements and roads
    // re-derive from seed + town tile, so a save from another world must
    // never inherit this world's settlements or road network.
    let townChanged = false;
    if (d.site && Number.isFinite(d.site.tx) && Number.isFinite(d.site.tz)) {
      const savedName = typeof d.site.name === "string" && d.site.name ? d.site.name : "Town";
      const cur = getTownState().snapshot();
      townChanged = !cur || cur.tx !== d.site.tx || cur.tz !== d.site.tz || cur.name !== savedName;
      if (townChanged) {
        getTownState().setTown({ tx: d.site.tx, tz: d.site.tz }, savedName);
      }
    } else if (seedChanged) {
      // Part B (§2i B1): the world seed changed but the save carries no town
      // (pre-M3 save) — the current town belongs to the OLD world and may not
      // even exist under the restored one. Re-roll a town under the new seed.
      getTownState().resetTown();
      townChanged = true;
    }
    if (townChanged || seedChanged) {
      // rebuildWorldForTown re-keys the solidity query (fresh cache) and
      // forces the terrain + minimap to repaint from the new truth — the
      // player may be standing still, so nothing else would trigger it.
      const town = getTownState().ensureTown();
      await this.rebuildWorldForTown(town);
    }
    // Player: position, vitality, alive.
    this.player.moveTo(d.x ?? 0, d.y ?? 0);
    const maxV = Math.max(1, Math.round(d.maxVitality ?? this.player.maxVitality));
    this.player.maxVitality = maxV;
    this.player.currentVitality = Math.max(1, Math.min(maxV, Math.round(d.vitality ?? maxV)));
    this.player.isAlive = true;
    // Exact world clock — day + hour survive the round-trip.
    if (d.clock) this.lighting.setTime(d.clock.hour, d.clock.day);
    // Fresh pack at the restored position, and a clean player turn.
    this.combat.clear();
    this.director.reset();
    await this.combat.spawnNearPlayer();
  }

  /** Floating rest flourish: "Slept 8h (+1.5)" gold-white, or "Waited 2h". */
  private restFeedback(hours: number, slept: boolean, healed: number): void {
    if (!this.player) return;
    const h = Math.round(hours * 10) / 10;
    const label = `${slept ? "Slept" : "Waited"} ${h}h`;
    const heal = Math.round(healed * 10) / 10;
    const text = heal > 0 ? `${label}  +${heal}` : label;
    const t = this.add.text(this.player.x, this.player.y - 28, text, {
      fontFamily: "monospace",
      fontSize: "20px",
      color: slept ? "#9ecbff" : "#e7d9c7",
    }).setOrigin(0.5).setDepth(12);
    this.tweens.add({ targets: t, y: this.player.y - 56, alpha: 0, duration: 1100, onComplete: () => t.destroy() });
  }

  /** Red "Ambushed!" flourish when a rest is interrupted in a Veil biome. */
  private ambushFeedback(): void {
    if (!this.player) return;
    const t = this.add.text(this.player.x, this.player.y - 28, "Ambushed!", {
      fontFamily: "monospace",
      fontSize: "24px",
      color: "#d94f3d",
    }).setOrigin(0.5).setDepth(12);
    this.tweens.add({ targets: t, y: this.player.y - 56, alpha: 0, duration: 900, onComplete: () => t.destroy() });
  }

  /** Floating "LEVEL UP" flourish (gold) when a kill's XP crosses a threshold. */
  private levelUpFeedback(levels: number): void {
    if (!this.player) return;
    const t = this.add.text(
      this.player.x,
      this.player.y - 32,
      levels > 1 ? `LEVEL UP ×${levels}` : "LEVEL UP!",
      { fontFamily: "monospace", fontSize: "22px", color: "#ffd166" },
    ).setOrigin(0.5).setDepth(12);
    this.tweens.add({ targets: t, y: this.player.y - 64, alpha: 0, duration: 900, onComplete: () => t.destroy() });
    if (this.audio.enabled) this.audio.onSfx("fragment"); // reuse the reward chime
  }

  /**
   * Recompute max vitality from the character's total CON (base + gear + buffs)
   * and reconcile current vitality: growing hearts also restores them, while
   * shrinking clamps current down so the bar never overfills.
   */
  private refreshCharacterVitality(): void {
    if (!this.player) return;
    const t = CharacterStore.getInstance().totalStats(equipmentBonuses());
    const max = maxVitalityFromCon(t.base.con);
    if (max === this.player.maxVitality) return;
    const delta = max - this.player.maxVitality;
    this.player.maxVitality = max;
    this.player.currentVitality =
      delta > 0 ? Math.min(max, this.player.currentVitality + delta) : Math.min(this.player.currentVitality, max);
  }

  /**
   * Grant the created character's role starting kit (once). Items are deduped
   * by key in the store, so re-running this after a reload re-grants the same
   * gear without duplicating it; equipping only fills empty slots.
   */
  private grantStartingGear(): void {
    const char = CharacterStore.getInstance();
    const view = char.view;
    if (view.needsCreation || !view.role) return;
    const inv = InventoryStore.getInstance();
    const keys = STARTING_GEAR[view.role];
    if (!keys || !keys.length) return;
    let added = false;
    for (const key of keys) {
      const def = ITEMS[key];
      if (!def) continue;
      if (inv.addItem({ ...def })) added = true;
      // Auto-equip the first weapon/armor/helm found into a free slot.
      if (def.kind === "weapon" || def.kind === "armor" || def.kind === "helm") {
        if (inv.equipped[def.kind] === null) inv.equip(def.kind, def.key);
      }
    }
    if (added) this.refreshCharacterVitality();
  }

  /** Viewport size (runtime-only in this sandbox's bundled types). */
  private viewportSize(): { w: number; h: number } {
    return {
      w: (this.scale.width as unknown as number),
      h: (this.scale.height as unknown as number),
    };
  }

  /** Current HUD-relevant state, for the React overlay to poll. */
  get hud(): HudSnapshot {
    return this.gameManager.snapshot();
  }
}

# The Obsidian Path — Project Reference (Memory)

This file is our persistent memory for the game. Update it whenever scope, tech,
design, or progress changes so future sessions pick up exactly where we left off.

## 1. Overview
- **Name:** The Obsidian Path
- **Genre:** Top-down retro procedural roguelite (dark, atmospheric descent/exploration)
- **Platform:** Web — Progressive Web App (PWA), runs in any modern browser
- **Engine/Framework:** Phaser 3.80 for the game runtime; Next.js 15 (App Router) as the app shell + Tailwind CSS for HUD/overlays
- **Status:** Pre-production — **turn-based RPG overhaul** (§2g): M1 (viewport lock + pixel art + turn-based core) **shipped**; M2 (title screen + multi-slot save/load) **shipped**; M3a (sites: tutorial glade + portal + random town + safe spawning) **shipped**; M3b (vendor shop + quest giver + starter quest) **shipped** — overhaul complete, world-sim phases (§2c/§2e) next.

## 2. Design Pillars (LOCKED IN with player — 2025 revision)
1. **Split aesthetic:** obsidian/black-glass is the FRAME — intro screens, menus, HUD chrome, and the Veil-corrupted zones. The WORLD itself is naturalistic and standard per biome (greens for plains/forest/jungle, sands for beach/desert, whites/light-greys/light-blue for snow, greys/browns + green grass for mountains, blues/greens for water, browns/greys + green plants for mud/marsh, tile/stone/wood pavements + brighter carpets/rugs for towns & indoors).
2. **Retro reference:** Ultima VII (The Black Gate) mood/palette-warmth + Tibia structure. **Perspective: Tibia-style top-down, tile-based, 32×32 tiles/characters** (confirmed — engine is already top-down, so no camera change needed). Sprite/tile designs may directly follow Tibia's conventions for easier map building.
3. Meaningful choices on a winding path (the "Path").
4. Tight, satisfying core loop that rewards exploration.
5. **A living world:** day/night cycle, NPC schedules (jobs, commerce, their own quests/pursuits), progressive AND random quests/events per area, monsters attacking on monster schedules. The wealth of a simulated world keeps it rich and alive (U7-style simulation density, Tibia top-down).

### Veil-corrupted zones (the lore bridge)
Obsidian/Ember/Frost survive as **Veil-corrupted zones** — unnatural, other-worldly biomes that bleed into the natural world. They keep their own monster sets, bosses, and mini-bosses. The Path itself is black glass; the lands around it are Britannia-real. This preserves the name/lore while the overworld goes naturalistic.

## 2b. Character Model (Phase 1 — in build)
Five base attributes + Charisma:
- **STR** — melee damage, carrying, physical feats (breaking locked doors/chests — non-magical; success can vary by hits needed or outright fail below a minimum), ranged weapon range (bows/crossbows/slings/throwing knives), stun/knockout chance.
- **DEX** — movement speed, dodging, parrying, trap avoidance, bows/crossbows, skill feats (accurate throwing, lockpicking, agility feats).
- **INT** — spellcraft: combat spells (wider AoE, more damage, longer range, longer duration) and protective/healing spells (stronger shielding, wider influence, stronger heals); also magic-defense/resist rolls.
- **CON** — health pool; resistance to physical damage sources (sleeping gas, poisons, etc.).
- **CHR (Charisma — added per player design)** — ALL communication: merchant discounts, free gifts, rare friendly monsters, better rewards, **parley** with intelligent humanoids (talk out of a fight), charm-like spells (influence a monster, or make it follow you as a serf). Mini-bosses may offer quests when the player rolls against their Charisma.

Derived abilities (locked combos): Melee Power = STR+DEX · Range Power = STR+DEX · Perception = INT+DEX · Spell Power = INT+DEX+CON · Physical Resistance = CON+STR · Magical Resistance = CON+INT. (CHR has no derived combo — its effects are direct checks; charm/serf spells are Phase 2+ hooks.)

**Roles** (starting attribute spreads): Warrior, Ranger, Wizard, Paladin, Rogue. **XP/leveling:** combat + quests + tasks grant XP; levels grant spendable Attribute Points. **Consumables** (food/drink/potions) heal + grant temporary buffs. **Spell/recipe learning:** at sufficient INT, learn spells/potion-recipes from town Wizards; recipes grant crafting skill when ingredients are in inventory (kept basic, per player).

### Paper doll (character sheet visual)
Male/Female choice at start (FIXED thereafter) + swappable visuals (hair, face, skin tone, facial hair for men). The sheet shows currently worn equipment/clothes/armor, weapons, carried bags/pouches (clickable → inventory), and active status effects (poisoned, sleeping, burning, confused, paralyzed, freezing…). Items render OVER the doll in slots with their attributes; gear bonuses can be stat-grants (+3 STR) AND derived-ability grants (+2 Melee Power, +3 Magic Resistance) — e.g. Ogre Sword, Magic Helm.

## 2c. World Simulation (design spec — future phases)
- Day/night cycle drives NPC schedules and monster activity windows.
- NPCs have jobs, commerce, and their own quests/pursuits; quests/events (progressive + random) tie into those schedules.
- Monster attacks follow monster schedules; area events can trigger off NPC/monster routines.
- Towns/indoors are their own content class (tile/stone/wood pavements, carpets/rugs, brighter colors).
- **Living-world occurrences** (player design): city guards/warriors fend off monster attacks at night (not every town); warring tribes meet in the open world (quest opportunities from either/both sides); animals hunt; races have their own habitats — elves in magical forests (structures built into giant trees), dwarves in/around/within mountains, halflings in forests near streams/lakes, pirates at beaches; larger cities are mostly human with odd races sprinkled in (dwarf blacksmith, elf wizard store owner, gnome shopkeeper).
- **Transport** (player design): NPC sellers of horses, boats, carriages (2-horse). Bought transport spawns near the player where space allows — EXCEPT boats/skiffs require proximity to water. Ships/galleys always persist where last docked; may be docked at a port and collected from any other port.
- **Magical House module** (player design): a transportable house stored in a **jewelled egg**; deployed anywhere there is flat room (transparent ghost outline — green = valid, red = obstructed; Deploy button greyed until green, or Cancel). Recall pulls it back into the egg; NPCs inside are left standing on the empty plot. Deploying elsewhere while deployed elsewhere vanishes the old spot (auto-recall). Interiors fully customisable: rooms for resting, storage (crates/boxes/bags); furniture purchased from vendors; a town Contractor allows expansions (upwards or downwards/basements). Starting house is modest and grows with upgrades. Wall/wallpaper colors, patterns, and further color choices for a pleasing aesthetic. Friendly NPCs may visit/drop off gifts; serfs/followers may enter. Housing is a player-driven long-term project layer.

## 2d. Dynamic Lighting (approved order A→C→B→D)
- Plan: Phaser native Light2D pipeline + custom occlusion.
- [x] **Phase A — DONE** (`systems/LightingSystem.ts`): SkyClock + ambient controller on Phaser's native Light2D pipeline. 40-min real-time day/night cycle (20 min day + 20 min night, smooth dawn/dusk; see §2f); keyframed ambient curve (warm dawn → full noon → ember dusk → cool night at a 42% readability floor). Only world objects routed through `lightify()` are lit (terrain tiles via `terrain.tilePipeline`, player + enemies via `combat.onSpawn`); HUD chrome/overlays/text stay on the default pipeline — crisp at every hour. WebGL-only with graceful Canvas degradation (clock keeps ticking, world renders unlit). `onPhaseChange(phase, t)` is the schedule hook for future NPC/monster routines. Verified shader math in bundled Phaser source: `output = texture × tint × (ambient + point lights)` — ambient-only works on sprites with no normal map.
- [x] **Phase C — DONE (machinery)** (`systems/OcclusionSystem.ts`): pure-math occlusion engine — `SolidityProvider` seam (open world today; towns/interiors/dungeons plug in wall + door geometry later with zero changes elsewhere — open doorways report non-solid, closed ones solid), DDA grid raycasting (Amanatides & Woo), visibility-polygon construction (24 angles × out/back rays), and a coarse `visibleFraction` (16 perimeter samples) that the registry applies as an intensity scale — a light behind a wall reads dimmer. Phaser's Light2D has NO native shadow support (verified in bundled source), so the polygon is the precise geometry a future shadow-mask darkness pass (Phase D) will erase from. Per-light cache with move/resize invalidation + detach cleanup. Runtime-verified against synthetic solids (open world = fraction 1 / no polygon; wall halves the light; ring-with-gap keeps the gap visible). Debug overlay: **O key** traces each light's visibility polygon. Per-pixel shadow masks land with Phase D / interior content.
- [x] **Phase B — DONE** (`systems/LightSourceRegistry.ts`): key-addressed point-light registry with clean attach/detach lifecycle (no light outlives its owner). `update()` repositions entity-following lights and animates a two-sine flicker per source. Three live sources wired: **equipment-derived player light** (`ItemDef.light` — fire-swords, staves, the Wanderer's Torch; gear swaps re-sync a frame later by polling the weapon slot), **enemy eye-lights** (`EnemyType.eyeLight` — wraith violet, imp ember; tracked via `combat.onSpawn`/`onDespawn`), and a **Veil-corrupted zone glow** that re-tints on every biome transition. Deliberately decoupled: the registry only manages lights; the scene decides which exist. WebGL-gated (bookkeeping-only on Canvas). Campfires/street lamps/window shafts arrive with the town/interior content layer — the registry API is already shaped for them.
- [x] **Phase D — DONE** (`systems/ShadowMaskSystem.ts`): shadow-mask darkness veil — a screen-space RenderTexture (depth 15: above sprites/juice, below the death banner) filled with a cool blue-black at an alpha derived from the sky clock's ambient luminance (`LightingSystem.darkness`, ~0.44 at deep night, 0 by day), punched through by every registered light via `RenderTexture.erase` (works on WebGL ERASE blend **and** Canvas `destination-out` — verified in bundled source). Unoccluded lights erase a pre-baked radial-gradient pool (smooth falloff, flicker/intensity-scaled); occluded lights erase their exact Phase-C visibility polygon plus a faint bleed halo, so light stops at walls/doors the moment interiors exist. **Color bleed**: `LightingSystem.setBiomeTint()` multiplies the ambient curve per biome (`BIOME_AMBIENT_TINTS` — violet wastes / warm hollows / cold reach), set on every biome transition. **Schedule wiring** (first live consumers of `onPhaseChange`): monsters hunt harder at night — `CombatSystem.setNightAggression()` composes floor-band × night bias on every enemy (`Enemy.setAggression`/`setNightFactor` → `recomputeAggression`); night 1.45×, dusk/dawn 1.15×, day 1.0×; applied at spawn and on transition. Veil zone glow swells after dusk (1.8× at night). **Window shafts**: `makeWindowShaft()` preset in the registry (warm candle / cool moonlit, gentle shimmer) — API-ready; visible effect lands with the town/interior content layer.

## 2e. Quests, Maps & Living World Evolution (design spec — future phases)

**Quest Log** (player design):
- Trackable quest log UI: multi-stage quests shown as checkpoint/sub-quest lists with completed vs pending state. Default view = current/pending quests.
- Players can **drop quests** from the log; if the NPC still promotes the same quest, it can be re-taken.
- **Quest types** (player design): the majority of quests are **one-time** — solve an issue or help an NPC for XP + rewards. A minority are **repeatable** (same quest, re-takeable after completion), and some are **repeatable with variation** — the same quest skeleton rolls with small differences each time: a different collection item, a different beast/monster to slay, or a different quest area. Variation should feel like a fresh errand, not a copy-paste.
- **One active quest at a time** (selected from the log). The active quest appears on the HUD; its target area is **highlighted on the mini map and large map**. If the quest area is off-screen, **guide icons on the map edge** point the player in the right direction. Unexplored map areas render dark, but the quest area marker **still shows over the dark/undiscovered region**.

**Maps** (player design):
- Purchasable from select vendors; buying a map **automatically reveals** those areas on mini + large map. Vendors typically sell maps of their **local area** only.
- Some NPCs sell **quest-area maps** as a sub-quest pickup within a multi-stage quest.
- Large map supports **zoom** (pinch on mobile/tablet, scroll wheel on PC).
- **Dynamic world maps**: the world changes over time and the map reflects it — a cave/dungeon may appear in a mountain, an orc camp may set up near a human town (player may attack it or take a town quest — which auto-appears if monsters threaten town borders), towns may expand or build defence walls.

**Living-world evolution** (player design, builds on §2c):
- **Travelling merchants**: set up temporary shops just outside villages/towns/cities, camp there 3–5 days, then move on. May hire the player for a security quest until they relocate.
- Progressive biome/area evolution keeps every region changing and challenging. Ideas will keep growing.

**Architecture notes for later implementation:**
- Quest model: data-driven quest defs (stages, triggers, rewards, quest-giver NPC id). Progress driven by engine events (kills, pickups, dialogue, map reveals) via a `QuestSystem` mirroring the existing decoupled-system pattern.
- Quest-type support for the taxonomy above: `repeatable?: boolean` on the def, and for variation quests a `variants` list (or a stage template with parameter slots — target item/monster/area rolled at take-time). The rolled variation is stored on the in-progress quest instance so the log, map marker, and guide icons track the *rolled* target, not the template. Re-taking a dropped/finished quest re-rolls the variation.
- Map rendering needs a persistent world/fog-of-war layer (the terrain renderer is currently per-frame around the player; a saved minimap canvas + fog mask is the natural home for reveal-by-purchase, dark-unexplored regions, and quest markers).
- Dynamic events (cave appears, orc camp) tie into the world-sim event layer from §2c and mutate both the world content and the saved map.
- Charisma (stats.ts) already exists as the attribute for parley/friendly-monster/reward rolls the user tied to quest interactions.

## 2f. Time, Sleep & Rest (Phase 1 — implemented)
- **Clock**: `LightingSystem` runs a 24-hour clock over a **40-real-minute cycle** — 20 min Day (06:00–18:00) / 20 min Night (18:00–06:00); 1 in-game hour = 100 s real. Exact in-game **day count** + hour tracked (`hour`, `dayCount`); phases: Dawn 06:00–08:00, Day 08:00–16:00, Dusk 16:00–18:00, Night otherwise. Starts Day 1 09:00.
- **Persistence**: `SaveManager` v3 — `saveClock({day, hour})` merged-write on every phase change, day change, every 30 s of real time, and after every rest. Legacy saves load cleanly (defaults to Day 1 09:00).
- **HUD**: clock chip top-center — `Day X · HH:MM (AM/PM)` + phase label (Sun/Moon icon); tapping it opens the Rest/Wait modal. `GameUI` gets `{day, hour, phase}` pushed through `gameManager.setClock()` each frame, polled at 1 Hz.
- **Rest/Wait modal** (`components/ui/RestModal.tsx`): presets — Wait 1 Hour, Wait Until Dawn (06:00), Wait Until 3:00 PM, Sleep Until Morning — each previews duration ("3h 20m", "tomorrow" marker when crossing midnight) + heal estimate; free picker for any hour 0–23 up to 24 h ahead. React→engine via `obsidian-rest` CustomEvent, result back via `obsidian-rest-result` (toast). Engine never imports React.
- **Rules** (`systems/restSystem.ts`, pure logic): resting blocked while enemies are alive ("Cannot rest with enemies nearby"); fast-forward fires `onPhaseChange`/`onDayChange` + clock persistence; healing blended by night fraction — **night sleep 0.5 HP/h vs daytime wait 0.15 HP/h** (no mana system exists yet; vitality only); **ambush interrupt chance** in Veil-corrupted biomes (obsidian 30%, ember/frost 20%) — on ambush 1–2 enemies spawn and the rest fails. All math runtime-verified.

## 2g. Turn-Based RPG Overhaul (player direction — locked 2026-12; THE active plan)

**Product pivot (player, verbatim intent):** shift from real-time block/swarm chaos to a
**structured, readable, turn-based mobile RPG loop** — references: *Pixel Dungeon* and
*Doom & Destiny*. Three milestones, each committed + verified on `main` before the next.

### Milestone 1 — Viewport lock, pixel art, turn-based core
- **Viewport lock:** `100dvh` body, `overflow: hidden`, `overscroll-behavior: none`,
  `touch-action: none` globally (game canvas + HUD); Phaser camera tracks the player
  tightly (snap-follow + shake) so the world fills the screen instead of floating.
  Virtual joystick + action buttons stay in safe screen corners.
- **Pixel-art pass (replace block/dot placeholders):**
  - Naturalistic biome overhaul (§2 pillar 1 finally implemented): height **and**
    moisture noise → plains/forest/beach/desert/snow/mountain/water/marsh, with the
    three Veil-corrupted biomes surviving as rare unnatural pockets (lore bridge).
  - Deterministic per-tile props drawn into the terrain pass: trees (pine/oak), rocks,
    cacti, reeds, waves, snow sparkles — readable pixel shapes, stable per tile (hashed).
  - Player + every enemy flavor re-drawn as distinct upright 32×32 pixel-art sprites
    (outlined, multi-tone; no sideways rotation — Tibia-style upright sprites, flip on
    horizontal facing). New natural-world flavors (e.g. rat) join the bestiary.
- **Turn-based core:** a `TurnDirector` state machine — PLAYER turn → action resolves
  (move/attack/use-item/wait/dodge-roll) → ENEMY turn (each active enemy within aggro
  range takes one action: step toward or strike) → back to PLAYER. One action per
  turn; snappy tween animation (~110–130ms per step) keeps it readable, not sluggish.
  Input is edge-triggered (joystick flick = one step, WASD press = one step); a WAIT
  button ends the turn without acting. Enemies idle outside aggro range — no dogpiles.
  New encounters trickle in as the player travels so the world never goes empty.
- **Death & exit:** clean Respawn on death (existing beat, explicit) + Exit to Main
  Menu (lands in M2's title screen; interim = full reload).
- HUD gains a turn indicator (Your Turn / Enemy Turn) so the loop state is always legible.

### Milestone 2 — Title screen + local multi-slot Save/Load — ✅ IMPLEMENTED
- **Title Screen** launches `/`: splash/branding + **New Game** (→ Character Creation,
  structured so an intro sequence can plug in later), **Load Game**, **Settings**.
- **In-game menu** (from the Paper Doll): **Save Game**, **Load Game**, **Settings**,
  **Exit to Main Menu**.
- **Save system** (localStorage, structured cleanly for future export/import):
  - Save Game → **New Save** row with custom-name text input on top of the save list;
    selecting an existing save overwrites it and refreshes its thumbnail + timestamp.
  - Lists sorted **latest first** in both Save and Load screens: thumbnail image
    (downscaled canvas snapshot), save name, date/time, **Delete** per entry.
  - Snapshot captures: character (stats/XP/gold/appearance/role), inventory + equipment,
    world position + biome, floor/quest state, world clock (day/hour). Load restores all.
- Settings (basic v1): audio on/off, control hints, credits.

**M2 implementation notes (shipped):**
- **Screen flow** (`app/page.tsx`): the app now launches into the **Title Screen**
  (`components/ui/TitleScreen.tsx` — branding + New Game / Load Game / Settings).
  New Game → game screen (its creation gate runs creation; if a character is already
  sealed, a confirm dialog wipes it first via new `CharacterStore.resetForNewGame()` /
  `InventoryStore.resetForNewGame()` — full pre-creation state incl. appearance/sex).
  Load Game → title-mode save list → pick → `setPendingLoad(id)` (`gameState/loadIntent.ts`,
  SSR-safe one-shot intent) → game screen; the scene consumes the intent at the end of
  `create()` and restores through the same path as in-game loads. Settings →
  `SettingsScreen.tsx` (SFX toggle, persisted via `gameState/settings.ts`,
  live-applied to a running scene through `obsidian-settings-changed`).
- **In-game menu**: the Paper Doll sheet gained a footer — **Save Game / Load Game /
  Settings / Exit to Main Menu** (exit dispatches `obsidian-exit`; the page tears the
  Phaser game down and returns to the title).
- **Save layer** (`SaveManager` named-save API, separate additive store
  `obsidian-path.saves.v1` — legacy slot records untouched): `createSave` /
  `overwriteSave` (refreshes thumbnail + timestamp) / `getSave` / `listSaves`
  (newest-first by `updatedAt`) / `deleteSave`. Payloads are pure JSON
  (`SavePayload`: character + inventory export payloads, floor, kills, vitality,
  position, world clock) — structured for future export/import.
- **Capture/restore** live in the scene (`scenes/game.ts`): `handleSaveRequest`
  serializes every store + run state + a downscaled canvas JPEG thumbnail
  (`captureThumbnail`, works on both renderers) and reports via
  `obsidian-save-done`; `handleLoadRequest`/`applySave` restore stores, run state,
  player position/vitality, the exact day+hour clock (`LightingSystem.setTime`), and
  spawn a fresh pack — `director.reset()` guarantees a clean player turn.
- **UI** (`components/ui/SaveLoadScreen.tsx`): one component, two modes — save mode
  (New Save name input on top; clicking an existing save overwrites it) and load
  mode (click to load); every entry shows thumbnail, name, localized date/time, and
  a Delete button; lists always sort newest-first.
- Runtime-verified: named-save create/list-order/round-trip/overwrite/delete against a
  stubbed localStorage. Engine + full-repo typechecks clean; `next build` green
  (`/` prerenders the title shell — still zero engine code on the server).

### Milestone 3 — Tutorial → Portal → random starting town + starter quest
Split into two commits (sequencing rule below):

#### M3a — Sites system: tutorial glade + portal + random town + safe spawning — ✅ IMPLEMENTED
- **Tutorial area**: 19×19 safe glade at the world origin — hint banners for
  move/attack/dodge, three **passive practice dummies** (high HP, no XP/drops,
  never act), and a glowing **portal** at the north edge.
- **Portal** transports the player (violet flash + re-seat) to a **random safe
  starting town**: 15×15 fenced hamlet (south gate, 5 pixel-art houses, central
  well, vendor + quest-giver NPCs) placed on a random buildable tile 24–64
  tiles out, one of 8 curated names.
- **Starter quest** (e.g. exterminate rats in the outskirts): minimal `QuestSystem`
  slice — one tracked objective, HUD progress, XP + gold reward. The full quest
  log / maps / living-world evolution remain §2e's future phases. *(M3b — next.)*

**M3a implementation notes (shipped):**
- **Pure site data** (`engine/world/sites.ts`, dependency-free apart from the
  grid constant + biome noise): `Site`/`SiteObject` model, `pickTownTile()`
  (random bearing, spiral scan until noise resolves to plains/forest/beach/
  desert), `makeTutorialSite`/`makeTownSite`/`generateSites`, tile↔world
  helpers. `TILE` moved to `engine/world/grid.ts` (re-exported from terrain.ts)
  so pure data stays out of React/SSR graphs.
- **Phaser-free town state** (`engine/gameState/townState.ts` singleton):
  town tile + name chosen once per new world, persisted across saves and scene
  restarts; New Game (`TitleScreen.confirmNewGame`) re-rolls it. Kept outside
  `GameManager` so the statically-imported title screen never pulls phaser
  into the SSR graph (GameUI stays behind the ssr:false dynamic boundary).
- **SiteManager** (`engine/world/SiteManager.ts`, scene-bound): builds the
  props as pixel-art Graphics routed through the Light2D pipeline (houses,
  well, fence segments, obsidian portal pillars + pulsing violet glow + a
  registered flickering point light); proximity-faded labels (sign text, NPC
  names, portal caption — stay unlit for crispness); dummies spawned through
  `CombatSystem.spawnAt("dummy", …)`; NPC tap zones dispatch the decoupled
  `obsidian-interact` window event (M3b's shop/quest dialogs will subscribe);
  `biomeAtTile`/`biomeAt`/`isSafe`/`respawnAnchor`/`townSpawnAnchor` queries;
  `rebuild()` swaps the whole site list when a save restores another town.
  Props are decorative in M3a — the world has no collision yet (interiors
  milestone brings solidity).
- **Terrain override** (`terrain.tileBiomeOverride` hook): site tiles render
  their forced biome (town ground `#8a8578`, 12th biome entry) instead of
  noise — a town on Veil-colored noise still reads as a town.
- **Safe zones + site-aware biome** (`combatSystem`): `setSafeZoneCheck`
  suppresses packs inside sites (tutorial + town); `setBiomeOverride` makes
  site ground win over noise for encounters, harshness, wardens, and glow
  tints (town gets a warm hearth-glow zone tint). Also fixed a latent bug:
  depth-band vitality scaling was gated behind an always-false condition and
  never applied — now applied to fresh spawns via the shared `place()` helper.
  `Enemy` gained `behavior: "passive"` + the `dummy` flavor; passive foes get
  no strike callback, free-pass their turn, and don't count as HUD threats.
  `CombatSystem.remove()` tears dummies down without death payoff (rebuilds).
- **Scene wiring** (`scenes/game.ts`): new runs spawn at the glade center
  (0,0); sites are built after combat exists and before the first pack spawn;
  site-aware respawn (die in a site → re-seated at its anchor: glade center /
  town gate); stepping on the portal fires `travelToTown()` (flash + `moveTo`
  + shimmer chime — one-way in M3a, the walk back is part of the journey);
  NPC taps don't also swing the sword (hit-test guard on the global pointer
  handler); save payloads carry an additive optional `site` field
  (`{tx, tz, name}` — legacy saves load unchanged and keep their world's town);
  `applySave` restores/rebuilds the town only when it differs.
- Runtime-verified: 25 pure-logic checks under node (site shapes, fence gate
  gap, object counts, tile↔world round-trips, `pickTownTile` ×25 always lands
  on buildable land, town-state semantics). Full-repo typecheck 0 errors;
  `next build` green (`/` still prerenders without engine code).

#### M3b — Vendor shop + quest giver + starter quest — ✅ IMPLEMENTED
- Vendor shop modal (React, buys weapons/armor/potions with CharacterStore
  gold), quest-giver dialog, `QuestSystem` (one tracked objective: kill/collect
  target + count, XP + gold reward), HUD quest tracker.
- Starter quest: "cull the rats" (rats spawn naturally on the outskirts).

**M3b implementation notes (shipped):**
- `gameState/quests.ts` — pure (phaser-free) QuestSystemStore singleton: one
  quest slot, `QuestDef` table (M3b: `starter` — slay 5 rats, +20 XP +25g),
  `notifyKill`/`notifyCollect` feeds, automatic completion at count (reward
  granted immediately), `exportPayload`/`applyPayload` ride named saves as an
  additive optional field, `obsidian-quest-update` event for live React sync.
  Phaser-free so the statically-imported Title Screen can reset it on New Game.
- `items/shop.ts` — pure vendor stock (13 keys: consumables → helmets → body →
  weapons, cheapest first) + `buyItem` (ownership check → gold check → spend →
  add, with a refund guarantee if the bag rejects the add). Price = the item's
  listed `value`. Unique-key inventory means carried items show "Owned" —
  consumables free the slot on use, so potions are repeatably buyable.
- `scenes/game.ts` — the CombatSystem kill hook now passes the slain Enemy and
  feeds `getQuestSystem().notifyKill(enemy.getFlavorKey())`; save payloads
  carry `quest` (SavePayload additive field) and load restores it.
- `components/ui/ShopModal.tsx` — vendor screen: live gold readout, stock rows
  with rarity dot / stat hints / price, Buy / Owned / unaffordable states,
  purchase feedback line ("Bought Iron Sword · −25g" / "Not enough gold").
- `components/ui/QuestDialog.tsx` — elder exchange with three live states:
  offer (pitch + Accept), in-progress (progress bar X/N), done (thank-you).
  Subscribes to `obsidian-quest-update` so kills progress it in real time.
- `components/ui/GameUI.tsx` — routes the decoupled `obsidian-interact` event
  to the shop/quest dialog; **quest tracker chip** pinned top-left (classic
  RPG quest-log position) showing title + live progress; completion toast;
  the turn chip moved top-right so the two never collide on narrow phones.
- `world/SiteManager.ts` — the elder's bobbing "!" beacon now follows the
  quest slot: it hides the moment a quest is accepted and returns when the
  slot clears (New Game / load), synced via `obsidian-quest-update`.
- **Stacking fix:** `z-31`/`z-32` were used by the modal overlays but Tailwind's
  default z-scale skips them — the classes generated no CSS, so modals rendered
  UNDER the z-10/z-20/z-30 HUD (a likely contributor to the reported modal
  overlaps). `tailwind.config.ts` now declares both explicitly.
- Verified: full-repo typecheck 0 errors; `next build` green (`/` still
  prerenders without engine code); quest logic runtime-tested (target matching,
  count cap, auto-completion, reward grant, post-completion immunity).

**Sequencing rule:** each milestone = one commit (plan → implement → typecheck +
`next build` green → PROJECT.md updated → push → Vercel green) before the next begins.

## 2h. Phone Playtest Upgrade Pass (player direction — 2026; THE active plan)

Playtested on a Samsung Galaxy Z Fold: tutorial, portal, town, "Cull the Rats"
quest, Bram's shop, Paper Doll, and Inventory all work. Three upgrade groups
follow, shipped as clean verified milestones (M4 → M7), each one commit per the
sequencing rule above. Player is phone-only (no browser automation in sandbox) —
verification is `npm run typecheck` + `next build` green + deployed-bundle string
checks, then the player re-tests on device.

### Milestone 4 — Smart tap/swipe controls + targeted combat + modal input lock — ✅ IMPLEMENTED
- **4-way D-pad** (replaces the virtual joystick): discrete up/down/left/right
  buttons, hold-to-step, plus **swipe gestures** (swipe up/down/left/right on the
  world = step that way). Tap and swipe are disambiguated by movement distance +
  dwell time; D-pad/button hit-zones take priority over world gestures.
- **Smart taps** (screen → world → tile): tap **floor** → A* path-find & auto-walk
  (turn-locked, one tile per player action, cancelled by any manual input); tap
  **enemy** → auto-engage (approach until in reach, then attack — melee or ranged);
  tap **NPC/site object** → open its dialog (shop / quest / sign).
- **Ranged combat, unlimited ammo**: weapons gain `attackKind: "melee" | "ranged"`
  + a projectile flavor; ranged weapons fire a tweened projectile at the target
  (in range, not necessarily adjacent) and deal damage on impact. New ranged
  weapons added (bow → arrow, magic bow → magic arrow, ember staff → fireball,
  stormcaller → chain lightning). No ammo counter — every attack is unlimited.
- **Modal input lock**: a shared engine-side `uiInput` gate (enabled by default)
  that `GameUI` flips off while any modal (Paper Doll / Inventory / Shop / Quest /
  Rest / Save) is open; both the scene pointer handler and `TouchInput` ignore
  world input while it's off, and modals get a full-screen pointer-catching
  backdrop so taps can never reach NPCs or the world underneath.

### Milestone 5 — Paper-doll gear cycling + equipped-gear visuals — ✅ IMPLEMENTED
- **Draw equipped gear on the doll**: the Paper Doll sprite visibly renders the
  equipped weapon / armor / helm (and helm shape), re-baked from the live
  `Appearance` + equipped items.
- **Tap-to-cycle slots**: tapping an equipment slot on the Paper Doll cycles
  through the owned items for that slot (e.g. Leather Cap ↔ Iron Helm), equipping
  the next one; the HUD/inventory reflect the change immediately.

### Milestone 6 — Solidity, rivers & mountains + minimap/wayfinding ✅ SHIPPED
- **Solidity grid** ✅ (the `OcclusionSystem.SolidityProvider` seam + a shared pure
  `world/solidity.ts`): trees / rocks / cacti / fences / house walls / wells and
  **deep water / mountains** become impassable; A* pathfinding respects it, so
  tap-to-move routes around obstacles.
  - Shipped as ONE single-source-of-truth module: pure `describeTile(ix, iz)` →
    `TileDescription {biome, water, depth, pass, propSolid, structureSolid, solid}`,
    wrapped by `createSolidityQuery({siteBiome, siteSolid})` → a cached query
    (`describe / isSolid / isWalkable / isSolidAtWorld / clearCache`). Consumers:
    player step refusal (bump, no turn spent), enemy `pickDetourStep` + spawn
    placement, A\* tap-to-move, OcclusionSystem light rays, terrain renderer,
    minimap colors. The blocking-prop roll is the SAME `rand2(ix, iz, 999)` hash
    the renderer draws with, so every visible tree/boulder blocks and no
    prop is walk-through. Tapping an impassable tile walks to the nearest
    walkable neighbour (`nearestWalkableTile`, 4-tile Chebyshev rings) instead
    of dead-ending; a site rebuild clears the memo and forces a terrain repaint.
- **Rivers & mountains** ✅: a seeded river field carves winding rivers with a depth
  gradient (shallow = wadeable, deep = impassable unless a ford/bridge); mountains
  are crossable only via passes/paths. Terrain shading reflects depth (darker =
  deeper).
  - Shipped as single zero-contour noise fields with domain warp: river coverage
    ~4.5% of the map; `RIVER_DEEP`/`RIVER_SHALLOW` thresholds split deep vs
    wadeable, fords (`FORD_THRESHOLD`) are marked with crossing stones on both
    the terrain and the minimap; mountain `PASS_THRESHOLD` carves walkable
    saddle trails (warm path color) through impassable peaks. Terrain fill is
    a channel-wise lerp shallow→deep navy with ford brightening; grain is
    skipped on water so the gradient reads clean.
- **Minimap + quest wayfinding** ✅: a downsampled tile minimap in the HUD with a
  quest/target indicator (e.g. points toward the rats in the outskirts / back to
  town) and edge guide arrows when the target is off-screen, so players can't get
  lost leaving town.
  - Shipped as engine-push / React-poll: `gameState/minimap.ts` (pure store +
    `minimapTileColor`) holds ONE ~4Hz frame (25×25 patch, precomputed CSS
    colors + solidity flags + marker offsets + stamp); `GameScene.update`
    throttles `pushMinimapFrame()` at 250ms; `components/ui/Minimap.tsx` polls
    the store at 500ms, skips unchanged stamps, and paints a DPR-crisp 100px
    canvas (player diamond dead-center, gold quest ring / cyan town ring,
    rim-clamped guide arrows when off-patch, "N" tick, live aria-label).
    Marker priority: nearest living foe matching the active quest's targetKey →
    town spawn anchor → nothing. Placed under the turn chip (top-right);
    pointer-events-none; store resets on scene teardown.

### Milestone 7 — Ultima/Tibia art pass + NPC sizing + enterable interiors
- **Status: PARTIAL.** The sprite/tile *pipeline* shipped (multi-tone terrain,
  proportional 32×32 characters, enterable furnished interiors), but the art
  itself is still placeholder-grade in places — "Ultima VII / Tibia" is the
  target look, not the finished result. Tile/sprite visual refinement is
  ongoing work; do not treat this milestone as visually complete.
- **Art pass**: terrain, props, NPCs, and monsters move away from boxy
  placeholders toward richer Ultima/Tibia-inspired pixel art (outlined sprites,
  shading, per-biome props).
- **NPC sizing**: site NPCs drawn at the same scale as the player.
- **Buildings**: realistically scaled relative to characters; **enterable,
  furnished interiors** (tap a door → interior scene with furniture, exit back out).

## 2i. HUD / Vendor / Journal Pass + World Geography Pass (player direction — 2026; Part A → Part B)

Two verified passes from the Z-Fold playtest blueprint. **Part A ships first**
(each item independently verifiable: typecheck + build green + commit + push +
Vercel green), then **Part B** proceeds straight after. Currently working
collision, turn-based combat, and save/load stay intact throughout.

### Part A — HUD cleanup, controls, vendor selling, paper-doll cycling, quest journal
- **A1 · HUD cleanup & D-pad** ✅ IMPLEMENTED
  - The circular bag/padlock glyph button above the dodge/attack cluster is
    REMOVED from `TouchInput` — it duplicated the bottom-left hotbar's
    Inventory button (and read as a padlock).
  - The 4-way D-pad shrinks ~44% (arm radius `clamp(m*0.047, 16, 25)`, was
    `clamp(m*0.082, 28, 44)`) and sits fully clear of the bottom-left
    save/slot hotbar (raised to `h - spacing - r - 76`).
  - New Settings toggle **Show D-pad** (`showDpad`, default true) —
    `obsidian-settings-changed` live-hides/shows the engine-side D-pad for
    players who prefer tap-to-move + swipe only.
- **A2 · Paper-doll gear cycling** ✅ IMPLEMENTED
  - Fixed the M5 gating bug: a slot with exactly one owned item but nothing
    equipped was un-tappable (`canCycle = ownedCount > 1`), so the one case
    where cycling matters most — equipping your first/only item — was
    blocked. Now `ownedCount > 1 || (slot empty && ownedCount ≥ 1)`.
- **A3 · Vendor sell-back** ✅ IMPLEMENTED
  - `shop.ts`: `sellPrice(def) = max(1, floor(value/2))` + pure `sellItem(key)`
    (guards equipped items, removes from the unique-key bag, adds gold).
  - `ShopModal.tsx`: **Buy / Sell** tabs — the Sell tab lists everything
    carried (equipped items shown locked), exact sell values, one-tap selling.
- **A4 · Quest Journal + guaranteed rat marker** ✅ IMPLEMENTED
  - Quest system upgraded from ONE slot to a registry: `available/tracked/
    completed` entries + `activeId`, additive save payloads (`quest` legacy
    field still restores; new optional `questRegistry` field wins when
    present), `setActive`/`dropQuest` APIs, elder re-offers dropped quests
    (with "you left us hanging" flavor once `drops > 0`).
  - New **Quest Journal** modal (`QuestJournal.tsx`, opened by tapping the
    top-left quest chip): tabs **Current** (details, progress bar, Set
    Active, Drop) and **Completed** (claimed rewards). Journal is part of
    the modal input-lock gate; the chip is a real button now.
  - **Guaranteed rat wayfinding**: while an open kill quest is unfinished,
    the scene top-up-spawns its targets (`ensureQuestTargets`, throttled to
    one attempt / 4s, min 3 alive) on walkable tiles 6–14 tiles around the
    hero, outside every safe site — so the gold quest ring + rim arrow
    ALWAYS have a live target; `findWaypointMarker` feeds their exact
    coordinates to `pushMinimapFrame`.
  - `npm run typecheck` (`tsc --noEmit`) added to package.json as the
    standing verification gate alongside `next build`.

### Part B — Coherent geography, road network, Ultima VII/Tibia art & interiors
- **B1 · Coherent terrain**: lower elevation/moisture noise frequency so tiles
  stop reading as 1×1 confetti; regions group into plains, forest clusters,
  mountain ranges with passes, cohesive seas/lakes/rivers with proper
  deep→mid→shore depth rings. ✅ IMPLEMENTED
  - **Candidate-B frequencies** (`noise.ts`): height 0.0006 / moisture 0.0007 /
    temperature 0.0005 / corruption 0.0035 / pass 0.0011 (~30× stretch vs the
    confetti scales) — tuning harness: transition rate 149.6% → 60.0%, plains
    consolidated from 1,326 confetti specks into 87 coherent components (mean
    61, largest 994), ~30 mountain ranges, cohesive lakes/rivers.
  - **One world seed drives everything** (`world/worldSeed.ts`): every noise
    field is derived from a single seed string; fields rebuild lazily when the
    seed changes (`ensureFields()` guards every sample). New Game rolls a
    **fresh random seed** validated playable by a BFS over the real solidity
    grid (`world/seedCheck.ts`: connected continent around the glade + enough
    comfortable land in the town ring; resample loop, default-world fallback
    so New Game can never brick). Saves carry their seed
    (`SavePayload.worldSeed`, additive); restoring re-keys BEFORE any rebuild
    (boot-time load at `create()` top; mid-session load in `applySave`
    clears the solidity cache, forces terrain/minimap repaints, and re-rolls
    the town when a pre-M3 save's world seed replaces the live one).
  - **Depth rings** (`biomes.ts` → shared by `terrain.ts` + `minimap.ts`):
    `waterRingRgb(depth)` grades shore `#4aa3bd` → mid `#1d5c73` → deeps
    `#0b3346` over the solidity query's 0..1 depth (rivers: bed 1 / banks
    ≈0.25; ocean: shelf ≈0.3 / abyss 1) — what you SEE is what blocks you;
    fords warm-brighten. Both renderers now import ONE palette (no copies).
  - **Pass threshold** raised 0.37 → 0.48 for the new frequencies — rarer,
    meaningful corridors through continental ranges (harness: 8/8 town
    placements, 200/200 glade-reachability).
  - Runtime-verified: seed determinism (same seed → identical tiles; 1182/
    1600 tiles differ across seeds), ring monotonicity, playability rolls
    (~160ms/seed, first-attempt success on test seeds).
- [x] **B2 · Settlements & roads** (implemented — `world/settlements.ts` +
  `world/roads.ts`, both pure/seed-derived):
  - **Placement** (`settlements.ts`): 4–7 cities + 5 towns + 5 villages per
    world, greedily placed on the glade-BFS reachable set (per-seed cache in
    `seedCheck.ts`) — centers must be comfortable land (`plains/forest/beach/
    desert`), rect-scans only reject stamp-hostile tiles (water/mountains;
    props + Veil specks pave into built ground), and a **doorstep flood**
    guarantees every settlement's south gate opens onto substantial connected
    land (no sealed city pockets, no island settlements). Multi-gate cities
    per the user injection: `deriveFeatureGates` adds forest/water/farm
    entrances from what each settlement borders; walled cities cut fence gaps
    at every gate, open hamlets get gateposts.
  - **Roads** (`roads.ts`): hierarchical network — a stone MST backbone links
    every city, dirt branches spur to each town/village. Heap-backed A*
    (300k-node budget) routes settlement→settlement on the PRE-road world;
    anchors are **approach tiles** (first walkable ring OUTSIDE the rect —
    the old gate-tile anchor could trap A* inside a walled pocket, the root
    cause of the early route drops). Routes drop only on genuine
    impassability; paint is post-routing (roads never alter walkability).
  - **Settlement fabric** (`sites.ts`): every tier hosts an **inn + stable
    annex** (inn name deterministic per settlement — "The Gilded Tankard"
    etc.; fenced horse pen with a gate that never shares the barn tile),
    farm rings (`generateFarmPlans`, keyed "town" + per-settlement id) stamp
    **cornfields / orchards / pastures** just outside the walls — ground
    rides on `Site.grounds` through the SAME `siteBiome` seam as site biome,
    so terrain, minimap, and collision all agree tile-by-tile and roads paint
    OVER fields. Orchard trees + pen fences are solid; livestock (chicken/
    pig/sheep/cow/horse) are decorative.
  - **Rendering** (`SiteManager.ts`): inn (two-storey timber + mossy-slate
    roof + amber windows + hanging sign + proximity name label), stable barn
    (planks, braced double door, hayloft), gatepost pair with destination
    label ("To the hunting woods"…), multi-tone orchard trees, and five
    livestock sprites; `biomeAtTile` gained an **O(1) grounds map** (rebuilt
    with every site list) so farm ground flows through the one override seam.
  - **Sim-verified** (`sim-b2.ts` + `sim-road-diag.ts` import the REAL engine
    modules): 10/10 trials + 60/60 stress trials clean — 160/160 + ~900/900
    routes routed, 0 drops, 0 dirty town rects, all tap-to-move corridors
    exist. Placement/routing params **LOCKED** at this reliability.
  - **Roadside inns**: DEFERRED to B3 (name table + design note exist; the
    planner lands with the interior mechanic so the inn is enterable).
- **B3 · Art & interiors** — ✅ IMPLEMENTED (roadside-inn planner remains a
  documented future item; the guardrailed scope was art + interiors):
  - **B3a terrain multi-tone pass** (`terrain.ts`, `5ae7130`): per-biome tone
    ramps + deterministic texture stamps replace flat fills, Bayer-ordered
    dither bands transition between biomes, shore/waterline treatment, pass
    trails stay clean of scree speckle.
  - **B3b buildings & interiors** (`world/buildings.ts` + `sites.ts` +
    `SiteManager.ts`): distinct footprints by kind/tier (house/hut/shop/inn —
    stone/timber walls, doors, windows, chimneys, gables), enterable furnished
    interiors (floorboards, rugs, beds, tables, shelves, shop counters, hearth
    light), three-layer depth model (interior 0 < walls 1 < roof 11) with roof
    cutaway when the hero stands inside. Solidity derives from the same spec
    (`buildingSolidTiles`) so collision always matches the render.
  - **B3b proportional characters** (`assets/npcSprites.ts`, `enemySprites.ts`):
    NPC sprites baked through the shared 32×32/1.5× pipeline (`bakePartsTexture`
    in `pixelArt.ts`) — vendor with travel pack + gold sash, grey-bearded elder
    with staff — so townsfolk stand exactly as tall as the hero; straw training
    dummy sprite (high-contrast bullseye silhouette) replaces the grey blob.

## 3. Core Mechanics (implemented)
- **Step 1 — Player & input** (`entities/player.ts`): asset-free procedural sprite, 8-dir WASD+arrow movement via Phaser's active-keyboard API; orthographic camera follows the player each frame.
- **Step 2 — Noise → Biome terrain** (`systems/noise.ts`, `biomes.ts`, `terrain.ts`): per-tile height noise samples map to obsidian/ember/frost biomes and paint colored tiles around the player every frame.
- **Step 3 — Combat & encounters** (`entities/enemy.ts`, `combat/combatSystem.ts`): enemies spawn from terrain beneath the player (biome→flavor via `BIOME_TO_ENEMY`), chase with pack-separation AI, deal contact damage on a per-type cooldown; packs scale with depth.
- **Step 4 — Vitality & death loop** (`gameState/gameManager.ts`, `saveManager.ts`): run state (floor, vitality/maxVitality, alive flag) owned by GameManager; death → descend → respawn via click-to-restart overlay; runs persist to multi-slot saves.
- **Step 5 — Mobile touch controls & responsive HUD** (`entities/TouchInput.ts`, wired in `scenes/game.ts`): **visible** virtual joystick (bottom-left: base ring + travelling knob, generous 1.6× grab zone) + three drawn action buttons (sword = attack, dash = dodge, bag = inventory) at screen-space depth 18, so they read above the night veil; multi-touch safe (joystick tracks one pointer id while a second finger taps attack); touch-only via `pointer.wasTouch` + `(pointer: coarse)` gating, so desktop keeps keyboard/mouse and touch laptops reveal the controls on first tap; `touch-action: none` on the canvas; anchors recompute from the live viewport (cheap no-op unless dimensions change). Player consumes touch via a normalized unit-vector dir (`setTouchDir`) that overrides keyboard input while active.
- **Step 6 — Combat juice & weight** (`combat/EffectSystem.ts`): decoupled hit-feedback module (no direct Player/CombatSystem imports; the owning scene shares one instance). Public API: `hitStop(ms)` + `isFrozen()` freeze the whole frame for impact weight, `onHit(colorHex, ms)` fires a white-flash overlay + screen shake on contact, `addTrailPoint(x,y)` records dodge-ghosting trail samples (rendered behind the player), `addArc(ox,oy,dx,dy)` records an attack-swing arc that renders once per frame until it fades, and `deathBurst(x,y,count,colorHex)` scatters particles on enemy/animal kills. Player fires `onHit()` when struck; combatSystem shares the instance so camera shakes + flash draws on impact.
- **Step 7 — Progression depth & multi-slot saves** (`combat/combatSystem.ts`, `gameState/gameManager.ts`): escalating difficulty per Veil-reset band via a DEPTH_BANDS table (each band widens as you descend so the ramp stays readable) that scales BOTH enemy spawn stats AND contact damage by floor; HUD "Save" persists the active slot to multi-slot saves (`saveRun`) and "Slot Switch" buttons cycle slots, with tooltips reading each slot's deepest floor via `getInstance().loadRuns()`.
- [x] **Step 8 — Responsive UI scaling + inventory panel**: HUD anchored to viewport height (`h-dvh`) with responsive columns; save/slot bar bottom-left and inventory panel bottom-right (both above the death overlay). Phaser RESIZE mode in a full-screen canvas container attached to `gameRef.current`; Scale Manager's Resize plugin re-fills on orientation change. `components/ui/InventoryPanel.tsx` renders live from the singleton store (equip slots + consumables), polled every 400ms, toggled by the HUD inventory button with a dim backdrop that closes on outside tap.
- [x] **Step 8b — Loot drop-on-kill**: `CombatSystem` fires `rollLootFor(enemy)` from its post-kill hook, which reads `DROPS[enemy.getFlavorKey()]` and rolls depth-scaled odds into the singleton store; every biome pool maps to a spawnable enemy (incl. boar), so all drop tables are reachable. equip/unequip/useConsumable already exist on the store and are exercised by the panel.

## 4. Tech Stack Decision — LOCKED IN ✅
> **CHOSEN by player (2025-10-27).** Direction confirmed:
> - **Next.js 15** (App Router) — app shell, React components, routing
> - **TypeScript** — strict mode (`strict: true` in tsconfig)
> - **Phaser 3.80** — the actual game runtime; mounts into a full-screen canvas container
> - **Tailwind CSS 3** — HUD / overlay styling (dark theme tokens: obsidian, pathstone, ash, ember, frost)
> - **simplex-noise** — procedural terrain & biome generation
> - **lucide-react** — HUD iconography
> - PWA: `public/manifest.webmanifest` declared; service-worker registration is the next step (next-pwa or manual SW).

## 5. File Structure (actual)
```
the-obsidian-path/
├── PROJECT.md            # this memory file
├── README.md             # stack + commands
├── package.json          # deps: next, react, phaser, simplex-noise, lucide-react, typescript
├── tsconfig.json         # Next.js App Router config, strict TS
├── postcss.config.js     # tailwindcss + autoprefixer
├── tailwind.config.ts    # dark theme palette (obsidian/pathstone/ash/ember/frost)
├── public/
│   ├── manifest.webmanifest  # PWA manifest
│   └── sw.js             # service worker (network-first nav, precache shell + icons)
└── src/
    ├── app/              # Next.js App Router
    │   ├── layout.tsx    # root layout + manifest link
    │   ├── page.tsx      # "use client" screen state machine: title → game (dynamic ssr:false)
    │   └── globals.css   # @tailwind + viewport lock (100dvh, touch-action:none, no overscroll)
    ├── engine/           # Phaser scenes & core game modules
    │   ├── index.ts      # initGame(container) bootstrap — mounts Phaser into React DOM node
    │   ├── assets/       # 32×32 pixel-art sprite pipeline
    │   │   ├── pixelArt.ts    # shared outlined-sprite helper (draw-on-grid + outline pass + bakePartsTexture)
    │   │   ├── heroSprites.ts # appearance-driven hero bakes (poses, flip-facing)
    │   │   ├── enemySprites.ts # 9 distinct flavors (incl. straw training dummy, B3)
    │   │   ├── npcSprites.ts  # NEW (B3): proportional NPC sprites — vendor + elder (32×32/1.5×)
    │   │   └── SpriteManager.ts # texture/frame registry + bake helpers
    │   ├── entities/     # turn-based entity controllers
    │   │   ├── player.ts  # step/attack/dodge action API, pixel-art hero, vitality
    │   │   ├── enemy.ts   # turn-based Enemy: isAlive/takeDamage, pixel-art sprite, eye-light data, passive dummy flavor
    │   │   ├── boss.ts    # boss stub (text-only visuals)
    │   │   └── TouchInput.ts # VISIBLE edge-trigger joystick + attack/dodge/bag buttons (touch-only)
    │   ├── combat/       # turn-based combat
    │   │   ├── combatSystem.ts # biome→enemy pools, safe-zone + biome-override seams, solidity check + detour stepping (M6), spawnAt/place, XP, actEnemy
    │   │   ├── turnDirector.ts # turn core: player action → resolve → enemy actions → player
    │   │   └── EffectSystem.ts # hit-stop, shake, flash, particles, dodge ghosts
    │   ├── scenes/
    │   │   └── game.ts   # GameScene: camera snap-follow, turn plumbing, site wiring, save/load/exit listeners
    │   ├── world/        # NEW (M3a): structured locations stamped on the procedural world
    │   │   ├── grid.ts       # TILE constant (dependency-free; terrain.ts re-exports it)
    │   │   ├── sites.ts      # pure Site/SiteObject data: tutorial glade + town + settlement fabric (inns/stables/farms/gateposts, B2)
    │   │   ├── SiteManager.ts # props/labels/dummies/portal light, safe-zone + biome queries (incl. O(1) farm-ground map), NPC taps
    │   │   ├── pathfind.ts   # NEW (M4/M6): 4-way A* + nearestWalkableTile (walkability probe seam)
    │   │   ├── settlements.ts # NEW (B2): tiered procedural placement — cities/towns/villages, feature gates, doorstep floods
    │   │   ├── roads.ts      # NEW (B2): hierarchical road network — stone MST backbone + dirt branches, heap-A* routing
    │   │   ├── buildings.ts  # NEW (B3): pure building specs — footprints, furnished interiors, derived solidity
    │   │   ├── solidity.ts   # NEW (M6): pure collision truth — rivers/mountains/props/structures/roads → TileDescription + cached query
    │   │   ├── worldSeed.ts  # NEW (B1): world-seed registry — one seed string drives every noise field (pure, SSR-safe)
    │   │   └── seedCheck.ts  # NEW (B1): BFS playability gate + per-seed reachable-set cache (New Game resample loop)
    │   ├── items/
    │   │   ├── item.ts   # ItemDef templates + ItemLight + ConsumableEffect (heal/buff)
    │   │   └── shop.ts   # NEW (M3b): pure vendor stock + buyItem (gold check → spend → add, refund-safe)
    │   ├── gameState/    # run state, persistence, stores
    │   │   ├── gameManager.ts  # floor/vitality/kills + snapshot (incl. turn phase)
    │   │   ├── townState.ts    # NEW (M3a): phaser-free starting-town singleton (tile + name)
    │   │   ├── quests.ts       # NEW (M3b): phaser-free QuestSystem — one slot, kill/collect objectives, save-serializable
    │   │   ├── minimap.ts      # NEW (M6): phaser-free minimap frame store + depth-graded tile colors
    │   │   ├── character.ts    # CharacterStore: stats/XP/appearance + serialize/restore + resetForNewGame
    │   │   ├── inventory.ts    # InventoryStore: equip slots + consumables + serialize/restore
    │   │   ├── stats.ts        # 5 base stats, derived abilities, roles, XP/level, charisma helpers
    │   │   ├── loadIntent.ts   # SSR-safe one-shot pending-load id (title → scene handoff)
    │   │   ├── settings.ts     # settings store (SFX toggle), persisted
    │   │   ├── buildSnapshot.ts # HUD snapshot builder
    │   │   └── wardens.ts      # depth-band warden defs
    │   └── systems/      # terrain, lighting, time, persistence
    │       ├── noise.ts        # seeded simplex-noise (deterministic: height/moisture/temp/corruption)
    │       ├── biomes.ts       # 12 biomes (11 natural + town ground) + corruption solver
    │       ├── terrain.ts      # TerrainSystem: pixel tiles + deterministic props, tileDescribe seam (M6 single-source colors/depth), TILE re-export
    │       ├── saveManager.ts  # legacy slot records + named-save API (obsidian-path.saves.v1; additive `site` + `quest` fields)
    │       ├── LightingSystem.ts # SkyClock (40-min day) + ambient day/night controller
    │       ├── LightSourceRegistry.ts # key-addressed point lights: flicker + attach/detach
    │       ├── OcclusionSystem.ts # DDA raycast visibility polygons (SolidityProvider seam)
    │       ├── ShadowMaskSystem.ts # screen-space night veil + light cut-outs
    │       ├── restSystem.ts   # pure Sleep/Wait rules: combat gate, night-sleep healing
    │       ├── statusEffects.ts # biome harshness ticks + buffs
    │       └── AudioManager.ts # SFX synth (settings-gated)
    └── components/ui/    # Tailwind screens + HUD overlays
        ├── TitleScreen.tsx     # NEW (M2): title branding + New Game / Load Game / Settings (M3a: New Game re-rolls the town)
        ├── SettingsScreen.tsx  # NEW (M2): SFX toggle + credits
        ├── SaveLoadScreen.tsx  # NEW (M2): save/load list (thumbnails, newest-first, delete)
        ├── GameUI.tsx          # HUD: stats + clock chip + turn chip + death fork
        ├── CharacterCreation.tsx # name/sex/appearance/role flow
        ├── CharacterSheet.tsx  # paper-doll panel + M2 footer (Save/Load/Settings/Exit)
        ├── Doll.tsx            # paper-doll renderer
        ├── InventoryPanel.tsx  # live equip-slots + consumables panel
        ├── RestModal.tsx       # Sleep/Wait modal: presets + free picker, combat-gated
        ├── ShopModal.tsx       # NEW (M3b): vendor buy screen — live gold, stock rows, Buy/Owned states
        ├── QuestDialog.tsx     # NEW (M3b): elder exchange — offer / in-progress / done states
        ├── TrainerDialog.tsx   # NEW (playtest 2): sergeant's combat brief + skip-to-portal path
        ├── Minimap.tsx         # NEW (M6): corner minimap — 25×25 patch, town/portal/quest markers, rim guide arrows
        └── HudPanel.tsx        # dark panel wrapper
```

## 6. Progress Log
- [x] **PLAYTEST PASS 3 — Tutorial safety + portal ground + dummy interactivity fixes** — shipped (4 files):
  - **Root cause of "enemies in the tutorial" + "portal in deep water": one partial throw.**
    The sites block in `game.ts` wired the safe zone + dry-ground override and then ran
    `siteManager.build()` in the SAME try — if any site's builder threw, the catch tore the
    manager down and nulled `setSafeZoneCheck`/`setBiomeOverride`, so the world reverted to raw
    noise: encounters spawned right next to the player (96px ring), and the yard's dry-ground
    override vanished, rendering the portal on deep water. The tutorial yard is placed at the
    origin regardless of terrain, and natural ground there is water on nearly every seed (98/361
    yard tiles on the first roll; 0/40 seeds pass a natural-dry check — the yard has ALWAYS been
    artificial dry ground via the site override, so losing the override was guaranteed to flood
    it). **Fix**: data wiring is now split from visuals — the safe-zone + biome overrides read
    the site LIST (constructor data) and wire in their own try/catch; `build()` runs outside it,
    so a build failure keeps the world contract intact and only logs.
  - **`SiteManager.build()` isolation**: per-site try/catch (one bad builder no longer skips
    later sites or the dummy spawn loop — the orphan-signs/no-dummies symptom), per-spawn dummy
    catch, and a `finally` that arms `_ready` (a partial build can no longer leave the portal
    trigger dead and strand the hero in the tutorial).
  - **Tutorial ground enforcement**: `enforceTutorialPlacement` validates portal / trainer /
    dummy tiles against the structure-solidity map before drawing; a blocked tile relocates to
    the nearest free yard tile (ring scan, logged), and a blocked spawn center (0,0) is flagged.
    Site tiles are forced dry by `describeTile`'s siteBiome seam, so dry + walkable ground is
    now guaranteed for every tutorial entity.
  - **Strict safe-zone spawn filter**: `spawnOne` now re-rolls/skips safe-site tiles too
    (previously only the player's own tile gated the pack via `poolFor` — a hero standing just
    outside the fence could still draw a hostile inside the yard).
  - **Signs answer taps**: tap zones pin the hint text fully visible for 2.4s
    (`FadedLabel.pinUntil`, honored by the proximity fade); the zones join `interactives` so a
    tap is not also spent as a sword swing / walk step.
  - **Dummies reset, never die**: a knocked-down dummy pays no death burst / loot / XP / quest
    credit / kill count — the reap pass resets it to full vitality (`Enemy.resetForTraining`,
    white pulse) with a floating "the dummy resets" cue via the new `CombatSystem.onDummyReset`
    hook. Practice stays optional and endless; the portal remains the way out.
  - `npm run typecheck` + `npm run build` green.

- [x] **PLAYTEST PASS 2 — Tutorial yard, combat trainer, portal flow, minimap markers** — shipped:
  - **Tutorial yard** (`sites.ts`): the glade becomes a fenced 19×19 yard —
    a full fence ring with a 3-tile NORTH gate framing the portal disc as
    "the way out" and a 3-tile SOUTH gate aligned with the `roads.ts`
    footpath anchor (tile 0,10), so the road network genuinely connects on
    foot instead of dead-ending at a fence. Hint signs rewritten to orient:
    trainer, optional dummies, portal north, road south, Elder Rowan's first
    quest. The yard stays enemy-free (safe-site spawn suppression).
  - **Combat trainer NPC**: new `trainer` site-object kind + sergeant sprite
    (`npcSprites.ts` — crimson armor, pauldrons, back-sword, brow scar) +
    `TrainerDialog.tsx`: four short combat tips and an explicit skip path —
    the dummies are optional, and the portal disc through the north gate goes
    straight to the first town whenever the player wants.
  - **Portal → village flow**: portal arrival now shows an orientation
    flourish ("Find Elder Rowan — the gold '!'"), the cyan town marker is
    always on the minimap, and the starter-quest rats spawn naturally in the
    surrounding plains biome with `ensureQuestTargets` keeping ≥3 alive near
    the player after acceptance.
  - **Minimap multi-markers** (`minimap.ts` + `Minimap.tsx`): `marker` →
    `markers[]` — town anchor (cyan), portal while the hero is near it
    (violet, 24-tile range; travel is one-way, so a distant marker would be
    a lie), and up to 3 nearest living quest targets (gold); rim guide
    arrows + screen-reader labels updated to match.
  - **Honesty note**: the B3 "Ultima VII/Tibia art pass" claim is toned down
    to PARTIAL — the pipeline shipped, the art still needs visual refinement.
  - Verified: typecheck 0 errors, `next build` green.
- [~] **PART B3 — Ultima VII/Tibia art pass & enterable interiors (§2i)** —
  PARTIAL (pipeline + interiors shipped; art polish ongoing):
  - **B3a terrain multi-tone pass** (`terrain.ts`): per-biome tone ramps,
    deterministic texture stamps, Bayer-dither biome edge transitions, shore/
    waterline treatment — terrain reads as painted landscape, not flat fills.
  - **B3b enterable buildings** (`world/buildings.ts`): pure spec model —
    distinct footprints by kind/tier (house/hut/shop/inn), deterministic
    furnished interiors (floorboards, rugs, beds, tables, shelves, shop
    counters, vestibule door-flank reservations), solidity derived from the
    same spec so collision matches the render. `SiteManager` renders walls /
    roof / interior / furniture as separate depth layers (0/1/11) and cuts the
    roof away when the hero stands inside; hearths carry point lights; shops
    finally render (the dispatch had no `shop` case).
  - **B3b proportional characters**: shared `bakePartsTexture` baker
    (`pixelArt.ts`); `assets/npcSprites.ts` catalogue — vendor (travel pack,
    gold sash, hood feather) and elder (long grey beard, staff) — replacing the
    old 20px graphics figures with 32×32/1.5× sprites exactly as tall as the
    hero; straw training-dummy sprite with a painted bullseye replaces the
    grey-blob default so the tutorial target reads unmistakably.
  - Verified: typecheck 0 errors, `next build` green (`/` static prerender).
    Placement/routing sim params stay LOCKED per guardrail (no new sim runs).
- [x] **PART B2 — Settlements, roads & settlement fabric (§2i)** — shipped:
  - **Procedural settlements** (`world/settlements.ts`): 4–7 cities + 5 towns
    + 5 villages per world, BFS-validated placement (comfortable centers,
    stamp-hostile rect scans, doorstep floods — no sealed pockets or island
    towns), multi-gate cities (forest/water/farm feature gates derived from
    borders; fence gaps + gateposts per the user injection).
  - **Hierarchical roads** (`world/roads.ts`): stone MST backbone city↔city +
    dirt branches to towns/villages, heap-backed A* on the pre-road world,
    approach-tile anchors (the gate-tile anchor's sealed-pocket trap was the
    root cause of the early route drops). 10/10 + 60/60 sim trials clean —
    ~1,000/1,000 routes routed, params LOCKED.
  - **Settlement fabric** (`sites.ts` + `SiteManager.ts`): inn + stable annex
    in every settlement (deterministic tavern names, gated horse pens), farm
    rings of cornfields/orchards/pastures riding the same `siteBiome` seam as
    site biome (roads paint over fields), five new rendered object kinds
    (inn, stable barn, gateposts, orchard trees, 5 livestock sprites) + an
    O(1) grounds map in `biomeAtTile`. Roadside inns deferred to B3.
  - Verified: typecheck 0 errors, `next build` green (`/` static prerender),
    sim harnesses (`sim-b2` + `sim-road-diag`, real-engine imports) all
    checks passed.
- [x] **PART B1 — Coherent terrain + per-run world seeds (§2i)** — shipped:
  - **Candidate-B noise frequencies** (harness-validated: 149.6% → 60.0%
    transition rate, 87 coherent plains components, ~30 mountain ranges) —
    biomes read as landscapes, not confetti.
  - **One seed per world**: New Game rolls a fresh random seed, BFS-validated
    playable (`world/seedCheck.ts`) before the first sample; saves carry
    `worldSeed`; restores re-key the fields (boot + mid-session paths), with
    town re-roll for pre-M3 saves landing on a changed seed. Legacy saves
    fall back to the historical default world.
  - **Shared water depth rings** — `waterRingRgb` (shore → mid → deeps) in
    `biomes.ts`, consumed by BOTH the terrain renderer and the minimap (their
    private palettes deleted); pass threshold 0.37 → 0.48.
  - Verified: typecheck 0 errors, `next build` green (`/` still static
    prerender), 15/15 runtime seed-pipeline checks (determinism, ring
    monotonicity, playability rolls ~160ms).
- [x] **UPGRADE M6 — Solidity grid, rivers & mountains + minimap/wayfinding (§2h)** — shipped:
  - **Single-source-of-truth collision** (new pure `world/solidity.ts`, no Phaser):
    `describeTile(ix, iz)` → `TileDescription {biome, water: none|shallow|deep|ford,
    depth, pass, propSolid, structureSolid, solid}` over the seeded river/pass
    fields (single zero-contour field + domain warp, ~4.5% river coverage;
    RIVER_DEEP/RIVER_SHALLOW/FORD_THRESHOLD/PASS_THRESHOLD calibrated) + the site
    structure map (fences/house walls/wells) via injected `siteBiome`/`siteSolid`
    hooks. `createSolidityQuery` memoizes describe/solid per tile (positional key
    packing, 60k cap, `clearCache()` for site rebuilds). Wired into: player step
    refusal (bump + no turn spent), enemy detour stepping (`combatSystem.
    pickDetourStep`: dominant → secondary → flanks, holds position when boxed in),
    A\* tap-to-move (`requestWalkTo` now probes `isWalkable`; tapping an
    impassable tile falls back to `nearestWalkableTile`, 4-tile Chebyshev rings),
    engage approach (`stepTowardWorld` routes around blockers), OcclusionSystem
    light rays, spawn placement, terrain rendering, and the minimap.
  - **Terrain depth shading** (`systems/terrain.ts`): the render loop now asks
    the solidity query for the FULL tile description (`tileDescribe` seam
    replaces the old biome-override hook) — water fills channel-lerp
    shallow `#2d7d9a` → deep navy `#0b3346` with ford brightening + crossing
    stones, mountain passes draw a warm saddle trail, grain is skipped on water,
    and blocking props (tree/cactus/rock) draw EXACTLY when the query says
    `propSolid` (same `rand2(ix, iz, 999)` roll, salt-matched) — so the map never
    shows a walkable lie and no visible prop is walk-through. `invalidate()`
    forces a repaint after a load-path site rebuild.
  - **Minimap + wayfinding**: new pure `gameState/minimap.ts` (frame store +
    `minimapTileColor`, water graded by depth, solid tiles darkened 42%);
    `GameScene.update` throttles a 25×25-patch frame push at ~4Hz (colors
    precomputed engine-side, stamp for redraw-skip; marker = nearest living
    quest-target foe → town anchor → null); new `components/ui/Minimap.tsx`
    polls at 500ms and paints a DPR-crisp 100px canvas — player diamond
    center, gold/cyan marker rings, rim-clamped guide arrows off-patch, "N"
    tick, live aria-label — placed under the turn chip (top-right,
    pointer-events-none), store reset on scene teardown.
  - Verified: full-repo typecheck 0 errors, `next build` green (`/` still
    prerenders static — minimap.ts/solidity.ts/pathfind.ts are phaser-free);
    phone playtest pending (river wading/fords, pass corridors, tap-around
    obstacles, minimap marker + arrows).
- [x] **UPGRADE M5 — Paper-doll gear cycling + equipped-gear visuals (§2h)** — shipped:
  - **Equipped-gear visuals** (`components/ui/Doll.tsx`): the CSS paper doll now
    renders its equipped templates — a **helm** cap over the head (dome + brim +
    nose guard), an **armor** plate + shoulder pads over the torso (replacing the
    plain tunic), and the **weapon** held in the right hand. Weapon silhouette is
    picked from the template (`weaponShape`): bow (C-stave + string) for bows,
    staff (haft + glowing orb in the projectile color) for staves / other ranged,
    mace (haft + flanged head), else sword (blade + crossguard + grip + pommel).
    All shading derives from the item's `color` + CSS `brightness()` — the doll
    re-bakes itself whenever the equipped items change. Creation-screen previews
    simply omit the (optional) gear props, so nothing else changed.
  - **Tap-to-cycle slots** (`components/ui/CharacterSheet.tsx`): each paper-doll
    equipment slot is now a button — tapping it calls the new
    `InventoryStore.cycleSlot(slot)` (M4-era helper: equips the next owned template
    of that kind, wrapping; clears when none are owned) and re-reads the inventory
    view on the same tap, so the doll, the stat deltas, and the polled InventoryPanel
    all update immediately. A slot shows an owned-count badge only when it has >1
    option, so single-item slots read as plain display chips (no no-op taps).
  - Verified: full-repo typecheck 0 errors, `next build` green (`/` still prerenders
    static, no engine code server-side); M5 strings confirmed in the client bundle.
- [x] **OVERHAUL/UPGRADE M4 — Smart tap/swipe controls + targeted combat + modal
  input lock (§2h)** — shipped:
  - **4-way D-pad + swipe** (`entities/TouchInput.ts` fully rewritten): the virtual
    joystick is gone. Bottom-left D-pad (tap = one step, hold = repeat at 400ms then
    260ms cadence), swipe-on-world = step on the dominant axis (edge-triggered,
    latched until release), three action buttons bottom-right (attack / dodge /
    inventory). Touch-only (`pointer.wasTouch`), screen-space `scrollFactor(0)` at
    depth 18, anchors auto-scale to the viewport, explicit teardown on scene destroy.
  - **Smart taps** (`scenes/game.ts`): a world tap routes NPC/site object first (its
    own `obsidian-interact` zone already fired — de-duped via hit test), then an enemy
    within 44px → **engage** (approach until in reach, then attack), else the floor →
    **A\* tap-to-move**. Both queue one command consumed per player turn
    (`advanceAutoActions` in `update()`); ANY manual input (`submitStep/Attack/Dodge/
    Wait`) cancels the queue so the hero never fights the thumb. New pure
    `world/pathfind.ts` (4-way A*, Manhattan heuristic, walkability predicate seam for
    M6, 4000-node runaway guard, returns path excluding the start tile).
  - **Ranged combat, unlimited ammo**: `ItemDef` gains `attackKind` + `projectile`
    (`ProjectileFlavor`: kind/color/speed). `oak_longbow` (arrow), `gnarled_staff`
    (magic), and three new weapons — `moonlit_bow` (magic), `ember_staff` (fire, imps
    drop it), `stormcaller` (legendary, **chain lightning** to a nearby foe for half
    damage; wolves drop the moonlit bow). Ranged reach 288px vs melee 144px; damage =
    `1 + rangedDamageBonus(rangedPower) + weapon.stats.attack` (new `stats.ts` helper
    mirroring melee). Tweened glowing projectile on impact; CombatSystem's existing
    maintenance reaps projectile kills identically to melee (loot/XP/death burst).
    `shop.ts` dangling keys (`rusty_gladius`/`iron_sword`/`ember_brand` — never defined
    in ITEMS) removed; vendor stock now real melee + ranged weapons.
  - **Modal input lock**: new pure `gameState/uiInput.ts` gate (`setWorldInputEnabled`/
    `isWorldInputEnabled`); `GameUI` flips it off while ANY overlay is open (Rest /
    Shop / Quest / Inventory / Character sheet / Creation) and re-arms on unmount.
    `TouchInput` handlers, `onWorldTap`, and `advanceAutoActions` all bail while it's
    off; every modal already sits over a full-screen pointer-catching backdrop.
  - **Respawn grace**: `respawnWithGrace()` opens a 450ms window so the tap that revives
    you (or a stray tap on the death overlay) can't instantly re-issue a world command.
  - Verified: full-repo typecheck 0 errors, `next build` green (`/` still prerenders as
    the static title shell — no phaser/engine code in the server HTML); projectile-kill
    reap path audited against `combatSystem.update()`; DROPS keys confirmed against real
    spawnable flavors (imp/wolf).
- [x] **Mobile camera hotfix — true player-centering + fresh New Game** — the
  Z-Fold playtest exposed the real root cause behind "the world renders in the
  bottom-right corner": M1's snap-follow wrote `camera.x/camera.y`, which are
  the SCREEN-space viewport rectangle (the renderer's scissor), not the world
  scroll — so the visible world got cropped into a corner strip and slid off
  the canvas as the player moved. Fixed for good:
  - `game.ts` update now writes `camera.scrollX/scrollY` — the camera's
    WORLD-space view origin (verified against Phaser's `Camera.preRender`
    source: `worldView.x === scrollX` at zoom 1, view center = scroll + half).
    The viewport is now **perpetually dead-center on the player** every frame,
    shake offsets included, and nothing (taps, drags, rotation) can pan it
    away because scroll is rewritten each frame.
  - `EffectSystem.renderFlash` re-anchored to the same world-space view
    origin (it previously read `cam.x/cam.y` — it only looked correct while
    the camera was broken).
  - `ShadowMaskSystem` audited and confirmed correct as-is: `scrollFactor(0)`
    at (0,0), canvas-synced resize, exact `worldView` mapping — the night veil
    now lines up with the fixed camera.
  - Canvas pinned to its container via CSS (`display:block; position:absolute;
    inset:0; 100%×100%`) and the container div given the `phaser-container`
    class it was missing (the touch-action rules never matched before).
  - **New Game always starts fresh**: the persisted world clock is only
    restored when booting into a save (pending-load intent peeked in
    `create()`); any other boot calls the new `GameManager.resetRunState()`
    (floor / lifetime deaths / death guard / turn / clock defaults), so no run
    ever inherits a stale Day 2 or Floor counter. Also fixed a latent bug:
    `respawn()` never re-armed the `_wasAlive` death guard, so only the first
    death per session was recorded.
  - Verified: full-repo typecheck 0 errors, `next build` green (`/` prerenders
    as the static title shell, zero engine code on the server).
- [x] **OVERHAUL M3b — Vendor shop + quest giver + starter quest (§2g)** — shipped:
  pure `QuestSystem` (`gameState/quests.ts`: one slot, slay-5-rats starter
  quest, auto-completion at count with +20 XP +25g, save-serializable payload,
  `obsidian-quest-update` live events), pure vendor layer (`items/shop.ts`:
  13-key stock, refund-safe `buyItem`), `ShopModal` (live gold, Buy/Owned/
  unaffordable states) + `QuestDialog` (offer/progress/done) routed from the
  SiteManager's `obsidian-interact` event, HUD quest tracker chip (top-left,
  turn chip moved top-right to avoid collisions), completion toast, elder's
  "!" beacon hides while a quest is held, SavePayload additive `quest` field
  (rides named saves; TitleScreen New Game clears it). Also fixed a latent
  stacking bug: `z-31`/`z-32` weren't in Tailwind's default scale, so modal
  overlays rendered UNDER the HUD — now declared in `tailwind.config.ts`.
  Verified: full-repo typecheck 0 errors, `next build` green, quest logic
  runtime-tested (target matching / count cap / rewards).
- [x] **OVERHAUL M3a — Sites: tutorial glade + portal + random town + safe spawning (§2g)** — shipped:
  pure site data layer (`world/sites.ts`: tutorial 19×19 glade at the origin with
  hint signs + 3 passive dummies + north portal; 15×15 fenced town with south gate,
  5 houses, well, vendor + quest-giver NPCs; `pickTownTile` spiral-scans for
  buildable land 24–64 tiles out; 8 curated town names) on a new dependency-free
  `TILE` constant (`world/grid.ts`, re-exported from terrain.ts); **phaser-free
  town-state singleton** (`gameState/townState.ts` — New Game re-rolls the town;
  kept outside GameManager so the statically-imported title screen never pulls
  phaser into the SSR graph); **SiteManager** (pixel-art props through the Light2D
  pipeline, proximity-faded unlit labels, obsidian portal + registered flickering
  violet light, dummies spawned via `CombatSystem.spawnAt`, NPC tap zones
  dispatching `obsidian-interact`, `rebuild()` for save-restored towns,
  `respawnAnchor`/`townSpawnAnchor`); **terrain `tileBiomeOverride`** hook +
  12th `town` ground biome (site ground beats noise everywhere: render,
  encounters, harshness, wardens, glow); **combat seams** `setSafeZoneCheck`
  (no packs in sites) + `setBiomeOverride` (site-aware biome) + `remove()`;
  fixed a latent bug — depth-band vitality scaling was gated behind an
  always-false condition and never applied (now via the shared `place()`
  helper); `Enemy` passive behavior + `dummy` flavor (no strike callback, free
  turn, not a HUD threat); scene wiring: origin spawn, site-aware respawn,
  portal travel (violet flash + re-seat at the town gate), NPC-tap attack
  guard, additive optional `site` save field (legacy saves load unchanged;
  `applySave` rebuilds only on a town mismatch). Runtime-verified: 25 pure-logic
  checks under node (shapes, gate gap, tile↔world, pickTownTile ×25 on land,
  town-state semantics). Full-repo typecheck 0 errors; `next build` green.
- [x] **OVERHAUL M2 — Title screen + local multi-slot Save/Load (§2g)** — shipped:
  app now launches into a **Title Screen** (`TitleScreen.tsx`: branding + New Game /
  Load Game / Settings) instead of dropping straight into the world; New Game routes
  through Character Creation with a `resetForNewGame()` wipe if a character is already
  sealed; **named-save layer** in `SaveManager` (separate additive store
  `obsidian-path.saves.v1`, legacy slots untouched): create/overwrite/get/list
  (newest-first)/delete with pure-JSON `SavePayload` (character + inventory export
  payloads, floor, kills, vitality, position, world clock) — structured for future
  export/import; **scene capture/restore** (`handleSaveRequest` serializes every store
  + run state + a downscaled canvas JPEG thumbnail; `handleLoadRequest`/`applySave`
  restore stores, position/vitality, exact day+hour clock via `LightingSystem.setTime`,
  fresh pack, `director.reset()` for a clean turn); title→scene load handoff via
  SSR-safe one-shot `loadIntent.ts` consumed at the end of `create()`; **Paper-Doll
  footer menu** (Save Game / Load Game / Settings / Exit to Main Menu — exit tears the
  Phaser game down and returns to the title); `SaveLoadScreen.tsx` (one component,
  save + load modes: New Save name input, overwrite-on-click, thumbnail + name +
  localized date + Delete per entry, always newest-first); `SettingsScreen.tsx`
  (SFX toggle persisted via `settings.ts`, live-applied through
  `obsidian-settings-changed`). Runtime-verified: save round-trip/order/overwrite/
  delete against a stubbed localStorage. Engine + full-repo typecheck 0 errors;
  `next build` green (`/` prerenders the title shell — zero engine code on the server).
- [x] **OVERHAUL M1 — Turn-based RPG core, pixel art, viewport lock (§2g)** — shipped:
  viewport lock (`100dvh` + `touch-action:none` globals); seeded deterministic noise →
  11 naturalistic biomes (height+moisture+temperature+corruption solver; Veil biomes as
  rare pockets); pixel-tile terrain with deterministic props (trees/rocks/cacti/reeds/
  waves); 32×32 outlined pixel-art sprites (`assets/pixelArt.ts` helper, `enemySprites.ts`
  8 flavors, `heroSprites.ts` appearance-driven poses); **turn-based core**
  (`combat/turnDirector.ts`: player → resolve → one-action-per-enemy → player; aggro
  radius so packs never dogpile; edge-triggered joystick flicks + WASD/Space/Shift/E);
  camera snap-follow; HUD turn chip (Your Turn / Enemy Turn, transient phase filtered);
  clean death fork (RESPAWN + MAIN MENU buttons → `obsidian-exit` → title placeholder).
  Engine + full-repo typecheck 0 errors; `next build` green.
- [x] Greenlight direction & tech stack (Next.js 15 + TS + Phaser 3.80 + Tailwind)
- [x] Scaffold project: package.json, tsconfig, tailwind pipeline, PWA manifest
- [x] App shell: layout.tsx + page.tsx (full-screen canvas container + placeholder dark HUD)
- [x] Engine bootstrap: initGame() mounts Phaser into the React DOM node (page.tsx).
- [x] **STEP 1 — Player entity & input loop** (`entities/player.ts`): asset-free sprite,
    8-directional WASD+arrow movement via `update(dt)`, camera-independent controller.
- [x] **STEP 2 — Noise/Biome integration** (`systems/terrain.ts` + `scenes/game.ts`):
    TerrainSystem samples height noise per visible tile → maps to biome (biomes.ts rules) →
    paints colored Graphics tiles around the player; GameScene follows an orthographic camera.
- [x] Reconciled a messy prior scaffold: removed duplicate PascalCase files, fixed API mismatches
    (`getBiome` takes a string key not `{x,y}`; BIOMES colors are `#rrggbb` strings → hexToRgb;
    noise exports a `sampleHeight(x,z)` function not an instance method), and made Player.init() async.
- [x] Type-check: **engine is 100% clean** (Phaser's bundled types + simplex-noise). Only remaining
    tsc errors are React/JSX (`src/app/*`, `HudPanel.tsx`) — purely this sandbox's blocked `@types/*`.
- [x] **STEP 3 — Combat & enemy spawning** (`entities/enemy.ts` + `combat/combatSystem.ts`): biome→enemy
    mapping, chase AI with pack separation, contact-strike cooldown wired to the Threats HUD stat.
- [x] **STEP 4 — Vitality/health system & death loop** (`gameState/gameManager.ts`, `saveManager.ts` v2):
    damage tracking → full-vitality respawn, click-to-restart overlay (death→descend→respawn), multi-slot saves.
- [x] **STEP 5 — Mobile touch controls & responsive HUD** (`entities/TouchInput.ts`): decoupled virtual joystick + attack/dodge/inventory buttons with viewport-aware anchors; keyboard and touch coexist. Player consumes a normalized unit-vector dir that overrides keyboard while active. HudPanel gained an optional `className` prop so the portrait↔landscape columns can scale independently without clipping on narrow phones.
- [x] **Core-loop feel tuning** — consolidated hit feedback onto ONE `EffectSystem` module (screen shake + white flash overlay + spark bursts) and wired it: Player fires `onHit()` when struck, scene shares that instance so camera shakes/flash draws on impact; the old buggy duplicate `systems/effects.ts` was deleted. Dodge i-frames are respected by enemies (`!isInvulnerable` before striking). Enemy variety = 7 types (hunting animals boar/wolf + aggressive monsters wraith/imp/frostWight/brute/cultist) across obsidian/ember/frost biomes.
- [x] **Fixed critical player-movement bug** — `GameScene.update()` was driving combat/effects/camera but never calling `this.player.update(dt)`, so the sprite was frozen while enemies chased a static target. Added `player.update(delta)` as the FIRST line of the loop (enemies read the player's live position each frame, so it must advance before combat runs). Verified: engine is 100% type-clean.
- [x] **STACK 1 — Combat juice & weight** (`combat/EffectSystem.ts`): decoupled hit-feedback module shared by Player + scene; `hitStop()` freezes the frame for impact weight, `onHit()` fires white-flash + screen shake on contact, dodge ghosting renders a fading trail via `addTrailPoint()`, attacks draw a one-frame swing arc via `addArc()`, and kills scatter `deathBurst()` particles. Verified in engine (type-clean).
- [x] **STACK 2 — Progression depth & multi-slot saves**: DEPTH_BANDS table scales enemy spawn stats AND contact damage by floor band; HUD "Save" persists the active slot via `saveRun()`, "Slot Switch" buttons cycle slots and tooltips read each slot's deepest floor via `getInstance().loadRuns()` (imported as an instance call — this sandbox's tsc won't resolve class static methods as named exports, a quirk not a defect).
- [x] **TASK #1 — Responsive UI Scaling finalized**: portrait↔landscape now scales cleanly. The HUD is anchored to viewport height (`h-dvh`) with responsive column widths; the save/slot bar sits bottom-left and the inventory panel bottom-right (both raised above the death-beat overlay via `z-31`), so nothing overlaps or clips on rotation. Phaser uses RESIZE scale mode inside a dedicated full-screen canvas container attached to `gameRef.current`, and the Scale Manager's Resize plugin auto-re-fills the viewport on orientation change — no letterbox gaps, no distortion. **Fix applied this checkpoint**: `TouchInput.resize()` was never called, so on mobile the joystick + action buttons stayed pinned at origin (unusable); it is now recomputed every frame from the live viewport inside `GameScene.update()`, so anchors follow rotation/resize and never clip.
- [x] **TASK #2a — Inventory UI panel**: `components/ui/InventoryPanel.tsx` renders live from the singleton store (equip slots + consumables), polled every 400ms; toggled by a single decoupled CustomEvent so BOTH the HUD button and the on-screen touch inventory button open/close it identically without importing React state into the engine. Backdrop closes on outside tap; sized fluidly (`min(92vw,18rem)`) for narrow phones.
- [x] **TASK #2b — Loot drop-on-kill**: `CombatSystem` fires `rollLootFor(enemy)` from its post-kill hook, which reads `DROPS[enemy.getFlavorKey()]` and rolls depth-scaled odds into the singleton store; every biome pool now maps to a spawnable enemy (incl. boar), so all drop tables are reachable. equip/unequip/useConsumable already exist on the store and are exercised by the panel (`use` restores vitality via the player ref + fires a heal flourish).
- [x] **AESTHETIC PIVOT (player-confirmed)** — world becomes naturalistic per-biome (Tibia top-down, 32×32); obsidian/black-glass demoted to frame (menus/intro/HUD) + Veil-corrupted zones. Pillars, character model, paper doll, world-sim spec, and Charisma all recorded in §2/§2b/§2c.
- [x] **CHARISMA added as 5th base attribute** (`gameState/stats.ts`): `chr` in `BaseStats`/`BASE_STATS`/merge helpers/`BASE_STAT_KEYS`; role spreads rebalanced to sum 25; new `merchantDiscount(chr)` (−1%/pt over baseline, cap 25%) and `charismaCheck(chr, dc)` (d20 + ±1/2pts modifier) helpers for commerce/parley/charm/serf/friendly-monster/mini-boss-quest rolls. Charm spells & serf-followers are Phase 2+ hooks.
- [x] **World-sim + lighting + housing/transport design recorded** (§2c/§2d): living-world occurrences (guard/monster skirmishes, tribal war, animal hunting, racial habitats), transport rules (spawn-near vs dock-persisted), the magical House module (jewelled egg, ghost-outline deploy, expandable/customisable interior), and the approved lighting order A→C→B→D.
- [x] **Character build (Phase 1) — COMPLETE** (commit `d0894aa`, pushed to `mosske/obsidian-path`): stats.ts (5 stats incl. Charisma, derived abilities, roles, XP math), character.ts (CharacterStore: name/sex-lock/appearance/role/gold/XP/points/spells/recipes/active buffs), `Doll.tsx` paper-doll renderer, `CharacterSheet.tsx` panel, `CharacterCreation.tsx` overlay, consumable-buff path via `onUseConsumable` hook, and all discovered bugs fixed (`inventory.find()` self-recursion, `useConsumable` heal-gate, `player.ts` always-true cooldown checks, `statusEffects` dropped-tick accumulator, `saveManager` load/saveRun slot writes, `InventoryPanel.cycleEquip` re-equip bug). Full-repo typecheck clean (React shim).
- [x] **LIGHTING PHASE A — COMPLETE**: `LightingSystem.ts` (SkyClock + keyframed ambient curve on Phaser Light2D) wired into `game.ts`; terrain tiles lit via new `terrain.tilePipeline` hook (applied at per-frame tile generation); player + enemies lit via new `spriteObject` accessors and `combat.onSpawn` hook; HUD/overlays/title text deliberately unlit for night readability. Graceful Canvas fallback (clock ticks, world unlit). Engine + full-repo typechecks clean. Boss stub remains text-only/unlit until its visuals land.
- [x] **Vercel/SSR audit + PWA — COMPLETE** (commit `5cfc866`): every browser-global path verified guarded (`typeof window` in `SaveManager.load()`/`CharacterStore.getInstance()`, try/catch storage, Phaser boots only in `useEffect`, no module-scope side effects) so `next build` never hits `window is not defined`. Added `public/sw.js` (network-first navigations w/ cache fallback, stale-while-revalidate for `/_next/static/*`, precached shell), placeholder 192/512 icons (raw zlib, zero new deps), extended manifest, linked it in layout, and registered the SW client-only + production-gated.
- [x] **LIGHTING PHASE B — COMPLETE**: `LightSourceRegistry.ts` (key-addressed point lights, attach/detach lifecycle, two-sine flicker, entity-following reposition) + three live sources wired into `game.ts`: equipment-derived player light (`ItemDef.light` on fire-swords/staves/Wanderer's Torch, gear-swap re-sync), enemy eye-lights (`EnemyType.eyeLight` — wraith violet / imp ember — tracked via new `combat.onSpawn`/`onDespawn` hooks + stable `Enemy.id`), and a Veil-corrupted zone glow re-tinting per biome transition. Field renamed `pointLights` to avoid colliding with Phaser's `Scene.lights`. Engine + full-repo typechecks clean (also dropped the `process.env` node-types dependency in the SW gate). Campfires/street lamps/window shafts deferred to the town/interior content layer — registry API already shaped for them.
- [x] **VERCEL BUILD FIX** (commit `014d5c6`): removed `"@types/phaser"` from `package.json` — the package 404s on npm (Phaser ships its own complete bundled types), and Vercel's `npm ci` failed on it. Lockfile regenerated; `npm ci --dry-run` verified; engine + full-repo typechecks still clean.
- [x] **LIGHTING PHASE C — MACHINERY COMPLETE**: `OcclusionSystem.ts` — pure-math (Phaser-free) occlusion engine: `SolidityProvider` seam for wall/door geometry (open world today, interiors later), DDA grid raycasting, visibility polygons (24 angles × out/back), coarse `visibleFraction` applied by the registry as an intensity scale (occluded light reads dimmer). Runtime-verified against synthetic solids. Debug overlay on the **O key**. Per-pixel shadow-mask pass deferred to Phase D / interior content. Engine + full-repo typechecks clean.
- [x] **VERCEL BUILD FIX — SSR PRERENDER** (commit `1a99af4`): corrects the §6 audit claim above — guarding `window` access was necessary but NOT sufficient: Next.js prerenders even `"use client"` pages to build the HTML shell, and phaser's DeviceOS module touches `navigator`/`window` at module scope, so the static `@/engine` import chain crashed `next build` on `/`. Fix: game UI moved to `components/ui/GameUI.tsx`, loaded via `next/dynamic(..., { ssr: false })` from a thin `"use client"` page — `/` now prerenders as a 1.41 kB static shell with zero engine code on the server. Also eliminated the `'phaser' does not contain a default export` webpack warnings (phaser's ESM entry has no default export): every engine import converted to `import * as Phaser from "phaser"` (all 9 namespaces used are verified named exports; type-side identical). `next build` verified green locally; `@types/react` now installed (build auto-installed it) so the full-repo typecheck is finally 100% clean without any shim.
- [x] **LIGHTING PHASE D — COMPLETE**: `ShadowMaskSystem.ts` — screen-space night veil (RenderTexture, depth 15) at ambient-luminance-derived alpha, erased per light: soft pre-baked radial-gradient pools for visible lights, exact Phase-C visibility-polygon cut-outs (+ bleed halo) for occluded ones; `RenderTexture.erase` verified working on both WebGL and Canvas paths in bundled source. Color bleed: `BIOME_AMBIENT_TINTS` multiplied into the ambient curve per biome. Schedules: first live `onPhaseChange` consumers — night hunt bias (1.45× aggression, composed floor-band × night on every enemy incl. spawns-after-dusk) and Veil-glow night swell (1.8×). `makeWindowShaft()` preset API-ready for the town/interior layer. Engine + full-repo typechecks clean; `next build` green.

- [x] **DAY/NIGHT CLOCK + SLEEP & WAIT — COMPLETE**: full overhaul of the time system. Clock lengthened from 4 min to a **40-real-minute cycle** (20 min day / 20 min night, 06:00/18:00 split, smooth dawn/dusk); `LightingSystem` now tracks exact **day count + 24-h hour** with `advanceHours()` (multi-day wrap, fires `onDayChange` per midnight + `onPhaseChange`), `setTime()` restore path, and 100 s-per-in-game-hour pacing. **SaveManager v3** persists `{day, hour}` (phase-change / day-change / 30 s / post-rest writes; legacy saves default to Day 1 09:00). **HUD clock chip** (`Day X · HH:MM AM/PM` + Dawn/Day/Dusk/Night phase, Sun/Moon icon) pushed via `gameManager.setClock()` each frame; tapping opens **`RestModal.tsx`** — presets (Wait 1 Hour / Until Dawn 06:00 / Until 3:00 PM / Sleep Until Morning) + free 0–23 h picker with duration/night-marker/heal previews. **`systems/restSystem.ts`** (pure, runtime-tested): combat gate ("Cannot rest with enemies nearby"), night-sleep healing **0.5 HP/h vs 0.15 HP/h daytime wait** blended by night fraction, Veil-biome **ambush interrupt** (obsidian 30% / ember+frost 20% → 1–2 enemies spawn via new `combat.spawnAmbushers()`, rest fails with "Ambushed!"). Engine↔React stays decoupled (`obsidian-rest` / `obsidian-rest-result` CustomEvents + success/fail toast). Engine + full-repo typechecks clean; `next build` green (`/` still a 1.41 kB static shell).
- [x] **DEVICE HOTFIX PASS — black world, dead Rest, HUD overlap, missing touch controls**: first real phone test surfaced four linked failures; all root-caused and fixed in one pass.
  - **Black world (root cause)**: `TerrainSystem` extended `Phaser.Scene` but was constructed manually — Phaser only boots scenes registered with the SceneManager, so a hand-rolled `new Scene()` has **no `this.add` and no display list**. `terrain.create()` threw `Cannot read properties of undefined (reading 'graphics')`, aborting `GameScene.create()` mid-way (no combat, no touch controls, no GameManager bind), and `update()` then threw every frame on the undefined `combat`. Result: a black canvas (`backgroundColor #0a0a0c`) and a HUD frozen at its React defaults ("Day 1 · 09:00" — the hardcoded initial state, not the engine). **Fix**: `terrain.ts` rewritten as a plain scene-bound class — one persistent `Graphics` at depth −5, cleared and refilled per frame over the viewport-sized tile grid (with an anchor-skip so walking within a tile is free), `tilePipeline`/`biomeKey` preserved as public seams. `update()` also gained a defensive `if (!player/combat/terrain/gameManager) return` guard.
  - **Rest & Wait did nothing**: same root cause — `handleRestEvent` early-returned on the undefined `combat`. Beyond the create() repair, fast-forward is now an **animated time-lapse**: `startTimeLapse()`/`updateTimeLapse()` feed fractional hours into `advanceHours()` over ~120 ms/game-hour (clamped 0.8–3 s), so the sky visibly races to the target while phase/day hooks fire naturally; heal + result toast stay immediate.
  - **HUD overlaps**: the top bar was two `justify-between` panels PLUS an absolutely-centered clock chip that landed on top of both on narrow phones; the bottom hint bar overlapped the save/slot panel. **Fix**: one flex row — stats left, **clock in-flow** (`shrink-0`, `pointer-events-auto`) center, threats right; panels are `min-w-0 flex-1` with `truncate` so they shrink instead of colliding; hint bar deleted; modal backdrops raised `/50 → /70` so the paper-doll/inventory screens read as clean modals.
  - **No mobile controls**: `TouchInput` was doubly broken — `wire()` discarded its callbacks (reset everything to no-ops), `resize()` was called with the anchors object instead of viewport dims (so it early-returned), button `y` was never assigned, and it drew **no visuals at all** — plus it was never constructed (create() aborted before that line). **Rewritten**: visible on-screen joystick (base ring + travelling knob, 1.6× grab zone) + three drawn buttons (sword/dash/bag glyphs) at depth 18 `scrollFactor(0)` (above the night veil, below the death banner); real multi-touch (joystick tracks one pointer id while a second finger taps attack); touch-only gating via `pointer.wasTouch` + `(pointer: coarse)` so desktop stays clean and touch laptops reveal controls on first touch; canvas `touch-action: none`; correct `resize(w, h)` with change-detection. Also fixed en route: click-anywhere respawn now gated on `isGameOver` (it silently restored vitality mid-run), the "YOU DIED" banner is screen-space and re-centered (it used to sit at world origin, off-screen after descending), the off-screen world-title text removed (React HUD carries branding), and the **double `combat.update()`** removed (scene + GameManager each ran the enemy sim every frame → 2× monster speed; GameManager is now the sole combat driver).

- [x] **FLOOR 0 BOOT HARDENING + GLOW REMOVAL + UNEXPLAINED-DEATH FIXES — COMPLETE** (one focused pass, 4 files): traced the entire `GameScene.create()` boot path and every B3 renderer (`pixelArt.ts`, `terrain.ts`, `SiteManager.ts`, `enemySprites.ts`, `npcSprites.ts`) — all bake/render paths are pure Graphics with no throw surface, so the crash class is a data-dependent throw in world-gen/sites/roads aborting `create()` before the touch/keyboard bindings (the PROJECT.md create()-abort precedent). **Boot hardening**: the sites generation/build block, the first encounter spawn, the character/inventory store wiring, TouchInput construction, and the boot save/load block each got their own try/catch with a `console.error` + soft fallback (run continues on the tutorial glade without settlements; run starts clear; defaults for stats; keyboard still binds; fresh run on load failure), and `wireRoadNetwork` now guarantees `this.solidity` — a road-routing failure falls back to the structure-only query instead of leaving readers without a collision truth; the combat solidity check is optional-chained. Camera centering, controls, and the minimap now bind no matter which subsystem fails. **Player glow removed**: the `zone:glow` Veil halo (a 260–300px additive pool glued to the hero in every biome) was washing out daylight terrain and the sprite — `retintZoneGlow` now only detaches the legacy key and never re-attaches; equipment torches (`player:light`) and enemy eye-lights are untouched. **Unexplained deaths fixed**: Frost/Ember harshness ticks were near-invisible (generic flash only, no HUD status) and the uncapped tick loop could burst on a backgrounded-tab delta — `statusEffects.update()` now caps at 2 ticks/frame and drops overflow time; every landed tick pops a floating `-n` number (cold blue Frostbite / ember orange Heatstroke, silent when a dodge's i-frames block it) and a new HUD badge under Vitality shows the active status ("Frostbite"/"Heatstroke") via `GameManager.setHarshness` → `snapshot().harshness`, cleared on run reset. `npm run typecheck` + `npm run build` green.

## 7. Open Questions / Decisions Needed
1. **Tech stack** — RESOLVED: Next.js 15 App Router + TS + Phaser 3.80 + Tailwind CSS (PWA). ✅
2. **Genre** — 2D top-down isometric roguelite ("The Obsidian Path"). ✅
3. **Scope** — modular prototype building; started with player movement → combat/encounters, progressing toward a fuller game. ✅
4. **Art style** — UPDATED (player-confirmed): Tibia-style top-down pixel art at **32×32 tiles/characters**, directly following Tibia sprite/tile design conventions for easier map building; Ultima VII palette-warmth/mood. Naturalistic per-biome world palettes (see §2). Obsidian/black-glass retained ONLY for menus/intro/HUD chrome + Veil-corrupted zones. Procedural placeholder shapes remain until final sheets are drawn. ✅
5. **Next build direction** — two parallel tracks: (a) responsive UI scaling verification/polish (Tailwind HUD + Phaser viewport must scale across portrait↔landscape phones without clipping overlays or text); (b) core-loop feel tuning (hit feedback, dodge/roll, enemy variety). *(open)*

## 8. Commands & Notes
- Run locally (normal env): `npm install` then `npm run dev` (http://localhost:3000). Build: `npm run build`, serve: `npm start`. Lint: `npm run lint`.
- Git repo initialized at project root.

## 9. Environment Notes — THIS SANDBOX
- This sandbox's npm mirror does **not** ship scoped `@types/*` packages (registry returns 404 for them). So `tsc --noEmit` / `next build` cannot fully pass **here**, even though the project is correct for a normal environment. Note: `@types/phaser` was also removed from `package.json` (commit `014d5c6`) — that package 404s on the *public* npm registry too (it was never a real package; Phaser bundles its own types), which is what broke the first Vercel build.
- Verified here: all runtime deps install cleanly (103 pkgs); TypeScript compiler runs; **the engine is fully type-clean** — Phaser ships its own bundled `phaser.d.ts` and simplex-noise uses `export =`, so no `@types/*` needed for the game logic. The ONLY remaining tsc messages are React/JSX (`TS7016`/`TS2503`/`TS7026`) in `src/app/*` + `HudPanel.tsx`, caused solely by this sandbox's blocked `@types/react`. They resolve on any normal machine.
- Next.js dev server also auto-installs `@types/react`+`@types/node`, which this mirror blocks, so it won't boot here either. Expected; not a project defect.
- **Status as of last check:** Stack 1 (combat juice), Stack 2 (depth scaling + multi-slot saves), Task #1 (responsive UI scaling) and Task #2a (inventory panel) are all implemented; the engine is type-clean. The only `tsc` messages are env-only React/JSX (`@types/react`) in `src/app/*`, `HudPanel.tsx` and now also `InventoryPanel.tsx` — caused solely by this sandbox's blocked `@types/react`; they resolve on any normal machine. HUD Slot Switcher reads each slot's deepest floor via `getInstance().loadRuns()` (an instance call) rather than importing the static name — this sandbox's tsc won't resolve class static methods as named exports, but it works at runtime and on a normal machine.

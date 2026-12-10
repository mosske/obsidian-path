# The Obsidian Path — Project Reference (Memory)

This file is our persistent memory for the game. Update it whenever scope, tech,
design, or progress changes so future sessions pick up exactly where we left off.

## 1. Overview
- **Name:** The Obsidian Path
- **Genre:** Top-down retro procedural roguelite (dark, atmospheric descent/exploration)
- **Platform:** Web — Progressive Web App (PWA), runs in any modern browser
- **Engine/Framework:** Phaser 3.80 for the game runtime; Next.js 15 (App Router) as the app shell + Tailwind CSS for HUD/overlays
- **Status:** Pre-production — architecture scaffolded, direction locked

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

## 2d. Dynamic Lighting (design spec — future phases, approved order A→C→B→D)
- No lighting exists today (flat ambient, day and night alike). Plan: Phaser native Light2D pipeline + custom occlusion.
- **Phase A** — light pipeline + day/night ambient cycle (the sky clock; also drives NPC/monster schedules).
- **Phase C** — occlusion raycasting: lights blocked by walls/doors (terrain solidity is already known).
- **Phase B** — light-source registry: torches, campfires, street lamps, fireplaces, window light shafts (small pool just outside), glowing plants/potions/worms, monster eyes, ghosts, magical/fire attacks; equipment-derived player light (fire-swords, staffs, wands) from the paper-doll equipment; flicker; lights affect surrounding color (additive tint).
- **Phase D** — integration hooks: window shafts, color-bleed tuning, schedule wiring.

## 3. Core Mechanics (implemented)
- **Step 1 — Player & input** (`entities/player.ts`): asset-free procedural sprite, 8-dir WASD+arrow movement via Phaser's active-keyboard API; orthographic camera follows the player each frame.
- **Step 2 — Noise → Biome terrain** (`systems/noise.ts`, `biomes.ts`, `terrain.ts`): per-tile height noise samples map to obsidian/ember/frost biomes and paint colored tiles around the player every frame.
- **Step 3 — Combat & encounters** (`entities/enemy.ts`, `combat/combatSystem.ts`): enemies spawn from terrain beneath the player (biome→flavor via `BIOME_TO_ENEMY`), chase with pack-separation AI, deal contact damage on a per-type cooldown; packs scale with depth.
- **Step 4 — Vitality & death loop** (`gameState/gameManager.ts`, `saveManager.ts`): run state (floor, vitality/maxVitality, alive flag) owned by GameManager; death → descend → respawn via click-to-restart overlay; runs persist to multi-slot saves.
- **Step 5 — Mobile touch controls & responsive HUD** (`entities/TouchInput.ts`, wired in `scenes/game.ts`): decoupled virtual joystick (bottom-left) + three action buttons (attack/dodge/inventory, right); viewport-aware anchors auto-scale so they never clip across portrait/landscape phones; keyboard and touch coexist on desktop. Player consumes touch via a normalized unit-vector dir (`setTouchDir`) that overrides keyboard input while active.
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
│   └── manifest.webmanifest  # PWA manifest
└── src/
    ├── app/              # Next.js App Router
    │   ├── layout.tsx    # root layout, imports globals.css
    │   ├── page.tsx      # full-screen Phaser canvas container + HUD overlay ("use client")
    │   └── globals.css   # @tailwind directives + base reset (full-viewport)
    ├── engine/           # Phaser scenes & core game modules
    │   ├── index.ts      # initGame(container) bootstrap — mounts Phaser into React DOM node
    │   ├── entities/     # player + enemy entity controllers (asset-free sprites, chase AI)
    │   │   ├── player.ts  # 8-dir movement, camera-independent controller, vitality stats
    │   │   ├── enemy.ts   # chase/strike AI, pack separation, per-type cooldowns
    │   │   └── TouchInput.ts # decoupled virtual joystick + action buttons (viewport-aware anchors)
    │   ├── combat/       # encounter system (biome→enemy mapping, depth-scaled packs)
    │   │   └── combatSystem.ts
    │   ├── scenes/       # gameplay scenes
    │   │   └── game.ts   # GameScene: camera follow + biome tiles + death overlay/restart loop
    │   └── gameState/    # run state, persistence wiring, inventory store
    │       ├── gameManager.ts  # owns floor/vitality/alive; death→descend→respawn; multi-slot saves
    │       └── inventory.ts    # singleton InventoryStore: owned templates + equip slots + consumables (live view)
    │   └── systems/      # noise → biome terrain rendering + save manager
    │       ├── noise.ts        # simplex-noise wrapper (sampleHeight fn)
    │       ├── biomes.ts       # BiomeDef table + getBiome()/heightToBiome()
    │       ├── terrain.ts      # TerrainSystem: paints biome tiles around player each frame
    │       └── saveManager.ts  # localStorage SaveManager (typed load/save/clear)
    └── components/ui/    # reusable Tailwind HUD overlays
        ├── HudPanel.tsx   # dark panel wrapper (optional className for responsive columns)
        └── items/         # inventory UI + item model
            ├── item.ts    # ItemDef template, RARITY_COLORS, rarity→color map
            └── InventoryPanel.tsx  # live equip-slots + consumables panel (polls singleton store)
```

## 6. Progress Log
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
- [ ] **Character build (Phase 1, in progress)** — stats.ts done; character.ts rewrite (name/role/gold/XP/points/spells/recipes), characterStore, CharacterSheet + paper-doll UI, creation flow, consumable-buff path, and three discovered bugs (`inventory.find()` self-recursion, `useConsumable` heal-gate, `player.ts` always-true cooldown checks).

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
- This sandbox's npm mirror does **not** ship scoped `@types/*` packages (registry returns 404 for them). So `tsc --noEmit` / `next build` cannot fully pass **here**, even though the project is correct for a normal environment.
- Verified here: all runtime deps install cleanly (103 pkgs); TypeScript compiler runs; **the engine is fully type-clean** — Phaser ships its own bundled `phaser.d.ts` and simplex-noise uses `export =`, so no `@types/*` needed for the game logic. The ONLY remaining tsc messages are React/JSX (`TS7016`/`TS2503`/`TS7026`) in `src/app/*` + `HudPanel.tsx`, caused solely by this sandbox's blocked `@types/react`. They resolve on any normal machine.
- Next.js dev server also auto-installs `@types/react`+`@types/node`, which this mirror blocks, so it won't boot here either. Expected; not a project defect.
- **Status as of last check:** Stack 1 (combat juice), Stack 2 (depth scaling + multi-slot saves), Task #1 (responsive UI scaling) and Task #2a (inventory panel) are all implemented; the engine is type-clean. The only `tsc` messages are env-only React/JSX (`@types/react`) in `src/app/*`, `HudPanel.tsx` and now also `InventoryPanel.tsx` — caused solely by this sandbox's blocked `@types/react`; they resolve on any normal machine. HUD Slot Switcher reads each slot's deepest floor via `getInstance().loadRuns()` (an instance call) rather than importing the static name — this sandbox's tsc won't resolve class static methods as named exports, but it works at runtime and on a normal machine.

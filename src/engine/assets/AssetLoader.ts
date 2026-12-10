import * as Phaser from "phaser";
import type { Scene } from "phaser";
import { SpriteManager, PLAYER_FRAME_KEYS, ENEMY_SPRITE_KEYS } from "./SpriteManager";

/** Enemy flavor keys — must match the combatSystem enemy pool. */
export const ENEMY_KEYS = [
  "wraith",
  "imp",
  "frostWight",
  "boar",
  "wolf",
  "brute",
  "cultist",
] as const;

type EnemyKey = (typeof ENEMY_KEYS)[number];

/** Canonical palette accent per enemy flavor (drives death-burst + tint). */
export const ENEMY_PALETTE: Record<EnemyKey, { name: string; colorHex: string }> = {
  wraith: { name: "obsidian", colorHex: "#2a1f3d" },
  imp: { name: "ember", colorHex: "#e0562b" },
  frostWight: { name: "frost", colorHex: "#7fd4ff" },
  boar: { name: "wild", colorHex: "#c96f8a" },
  wolf: { name: "shadow", colorHex: "#5a6b7a" },
  brute: { name: "stone", colorHex: "#8a7d6b" },
  cultist: { name: "ritual", colorHex: "#4be07a" },
};

/** Weapon flavor keys (equippable). */
export const WEAPON_KEYS = ["rustyDagger", "ironSword", "greatsword", "flameAxe"] as const;
type WeaponKey = (typeof WEAPON_KEYS)[number];

/** Armor flavor keys (equippable). */
export const ARMOR_KEYS = ["leatherVest", "chainMail", "obsidianPlate"] as const;
type ArmorKey = (typeof ARMOR_KEYS)[number];

interface ItemDef {
  key: string;
  /** Canonical accent color used to tint the icon + attack arc. */
  colorHex: string;
}

/** Structured catalog of every procedural placeholder texture we build. */
export interface AssetCatalog {
  player: void;
  enemies: Record<EnemyKey, string>; // flavor -> single-frame texture key
  items: {
    weapons: Record<WeaponKey, ItemDef>;
    armors: Record<ArmorKey, ItemDef>;
  };
  biomes: Record<string, string>; // biome name -> full-size tilemap texture key
}

/**
 * Procedural placeholder art pipeline.
 *
 * Builds every sprite sheet + tilemap the game needs from scratch (no external
 * files in this sandbox) using the SpriteManager's nearest-neighbor bake so all
 * textures stay crisp pixel-art on high-DPI mobile. The catalog is the single
 * source of truth for texture keys; entities reference them by name. Final art
 * asset sheets can drop into these same slots later without touching callers.
 */
export class AssetLoader {
  private readonly sm: SpriteManager;

  constructor(scene: Scene) {
    this.sm = new SpriteManager(scene);
  }

  /** Build every catalog texture and return the populated catalog. */
  async loadAll(scene: Scene): Promise<AssetCatalog> {
    await this.buildPlayerFrames(this.sm, scene);
    // Texture key === flavor key; the sprite registry and enemy pool stay in lockstep.
    for (const key of ENEMY_SPRITE_KEYS) await this.buildEnemyFrame(this.sm, key as EnemyKey);
    for (const key of WEAPON_KEYS) await this.buildItemIcon(this.sm, `item_${key}`, key as WeaponKey);
    for (const key of ARMOR_KEYS) await this.buildItemIcon(this.sm, `item_${key}`, key as ArmorKey);
    for (const name of ["obsidian", "ember", "frost", "wildlands"]) {
      await this.buildBiome(this.sm, scene, name);
    }
    return { player: undefined, enemies: this.enemyKeys(), items: this.itemDefs(), biomes: this.biomeKeys() };
  }

  private enemyKeys(): Record<EnemyKey, string> {
    // Texture key === flavor key (single source of truth in ENEMY_TYPES).
    // Flavor key === texture name (single source of truth in ENEMY_TYPES).
    const out = {} as Record<EnemyKey, string>;
    for (const key of ENEMY_SPRITE_KEYS) out[key as EnemyKey] = key;
    return out;
  }

  private biomeKeys(): Record<string, string> {
    return { obsidian: "biome_obsidian", ember: "biome_ember", frost: "biome_frost", wildlands: "biome_wildlands" };
  }

  private itemDefs(): AssetCatalog["items"] {
    const weapons: Record<WeaponKey, ItemDef> = {
      rustyDagger: { key: "rustyDagger", colorHex: "#b08968" },
      ironSword: { key: "ironSword", colorHex: "#cfd8dc" },
      greatsword: { key: "greatsword", colorHex: "#e0e0e0" },
      flameAxe: { key: "flameAxe", colorHex: "#ff7043" },
    };
    const armors: Record<ArmorKey, ItemDef> = {
      leatherVest: { key: "leatherVest", colorHex: "#8d6e63" },
      chainMail: { key: "chainMail", colorHex: "#90a4ae" },
      obsidianPlate: { key: "obsidianPlate", colorHex: "#2a1f3d" },
    };
    return { weapons, armors };
  }

  // ---------------------------------------------------------------------------
  // Player animation frames (idle bob / walk cycle / attack swing).
  // ---------------------------------------------------------------------------
  public async buildPlayerFrames(sm: SpriteManager, scene: Scene): Promise<void> {
    await sm.buildFrames("idle", 2, 24, 24, () => this.drawPlayerFrame(scene, sm, 0));
    await sm.buildFrames("walk", 4, 24, 24, (i) => this.drawPlayerFrame(scene, sm, i / 3));
    await sm.buildFrames("attack", 3, 24, 24, () => this.drawPlayerFrame(scene, sm, 1.5));
  }

  /** Draw the obsidian hero at a pose offset (0=idle, ~0.33=walk, 1.5=swing). */
  private drawPlayerFrame(_scene: Scene, _sm: SpriteManager, swing: number): void {
    const g = this.currentG();
    const s = 24;
    // Body silhouette (slightly wider when swinging).
    const bodyW = swing > 1 ? s * 0.9 : s;
    g.fillStyle(0x16161b);
    g.fillRect(s * 0.5 - bodyW / 2, s * 0.34, bodyW, s * 0.66);
    // Ember rim.
    g.lineStyle(1.5, 0xd94f3d, 1);
    g.strokeRect(s * 0.5 - bodyW / 2 + 0.5, s * 0.34 + 0.5, bodyW - 1, s * 0.66 - 1);
    // Frost-white eyes.
    g.fillStyle(0x8fb7c8);
    g.fillRect(s * 0.62, s * 0.44, s * 0.13, s * 0.13);
    g.fillRect(s * 0.79, s * 0.44, s * 0.13, s * 0.13);
    // Weapon silhouette in front (tinted by the equipped item at runtime).
    const wx = s * 0.82;
    g.fillStyle(0xdfe7f5);
    if (swing > 1) {
      // Raised blade during a swing.
      g.fillRect(wx, s * 0.16, s * 0.06, s * 0.4);
      g.fillRect(wx - s * 0.02, s * 0.5, s * 0.1, s * 0.08);
    } else {
      // Resting dagger.
      g.fillRect(wx, s * 0.36, s * 0.06, s * 0.4);
      g.fillRect(wx - s * 0.02, s * 0.5, s * 0.1, s * 0.08);
    }
  }

  // ---------------------------------------------------------------------------
  // Enemy single-frame sprites (one tinted silhouette per flavor).
  // ---------------------------------------------------------------------------
  /**
   * Phaser's `fillPath()` fills the CURRENT path (built with moveTo/lineTo) and
   * takes no arguments — calling it with point arrays silently draws nothing.
   * This helper converts flat [x,y] vertex pairs into a proper closed path +
   * fill, keeping polygon data terse at call sites.
   */
  private fillPoly(g: Phaser.GameObjects.Graphics, pts: number[][]): void {
    if (pts.length < 3) return;
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
    g.closePath();
    g.fillPath();
  }

  private async buildEnemyFrame(sm: SpriteManager, key: EnemyKey): Promise<void> {
    // Texture key equals the flavor key (see ENEMY_SPRITE_KEYS / ENEMY_TYPES).
    await sm.makeTexture(key, 24, 24, () => this.drawEnemy(key));
  }

  /** Draw a distinct silhouette per flavor (palette accent drives the tint). */
  private drawEnemy(key: EnemyKey): void {
    const g = this.currentG();
    switch (key) {
      case "wraith": // ghostly purple teardrop
        g.fillStyle(0x6a4c93);
        this.fillPoly(g, [[12, 2], [8, 8], [7, 10], [5, 13], [3, 16], [6, 18], [12, 20], [18, 18], [21, 16], [19, 13], [17, 10], [16, 8]]);
        break;
      case "imp": // red bat
        g.fillStyle(0xe0562b);
        this.fillPoly(g, [[4, 10], [8, 6], [12, 9], [16, 6], [20, 10], [17, 13], [12, 11], [7, 13]]);
        g.fillRect(9, 14, 6, 5);
        break;
      case "frostWight": // blue armored figure
        g.fillStyle(0x7fd4ff);
        this.fillPoly(g, [[8, 2], [16, 2], [16, 6], [13, 6], [13, 9], [15, 9], [15, 13], [9, 13], [9, 9], [7, 9], [7, 6], [4, 6], [4, 2]]);
        break;
      case "boar": // pink snout
        g.fillStyle(0xc96f8a);
        this.fillPoly(g, [[15, 3], [22, 5], [20, 12], [17, 14], [12, 14], [10, 12], [8, 9], [6, 11], [4, 8]]);
        g.fillRect(3, 6, 6, 5);
        break;
      case "wolf": // gray canine
        g.fillStyle(0x5a6b7a);
        this.fillPoly(g, [[2, 9], [6, 5], [10, 8], [14, 6], [18, 9], [16, 13], [12, 12], [8, 13], [6, 11]]);
        g.fillRect(7, 13, 6, 5);
        break;
      case "brute": // tan hulking blob
        g.fillStyle(0x8a7d6b);
        this.fillPoly(g, [[4, 2], [20, 2], [22, 8], [19, 8], [19, 13], [15, 13], [15, 16], [9, 16], [9, 13], [5, 13], [5, 8]]);
        break;
      case "cultist": // green robed figure
        g.fillStyle(0x4be07a);
        this.fillPoly(g, [[8, 2], [16, 2], [18, 6], [19, 13], [16, 15], [12, 14], [10, 15], [7, 13], [8, 6]]);
        break;
    }
  }

  // ---------------------------------------------------------------------------
  // Equippable item icons (weapon blades + armor plates).
  // ---------------------------------------------------------------------------
  private async buildItemIcon(sm: SpriteManager, key: string, _defKey: WeaponKey | ArmorKey): Promise<void> {
    await sm.makeTexture(key, 20, 20, () => this.drawItem(_defKey));
  }

  /** Draw a small weapon blade or armor plate silhouette. */
  private drawItem(kind: WeaponKey | ArmorKey): void {
    const g = this.currentG();
    if (kind === "flameAxe") {
      // Axe head + hilt.
      g.fillStyle(0xd7ccc0);
      this.fillPoly(g, [[2, 4], [18, 6], [15, 13], [5, 11]]);
      g.fillRect(9, 13, 2, 6);
    } else if (kind === "greatsword") {
      // Long blade + crossguard.
      g.fillStyle(0xe0e0e0);
      this.fillPoly(g, [[4, 3], [16, 3], [15, 15], [5, 15]]);
      g.fillRect(7, 15, 6, 2);
    } else if (kind === "ironSword") {
      // Straight blade + grip.
      g.fillStyle(0xcfd8dc);
      this.fillPoly(g, [[9, 3], [11, 3], [11, 15], [9, 15]]);
      g.fillRect(7, 15, 6, 2);
    } else if (kind === "rustyDagger") {
      // Short dagger.
      g.fillStyle(0xb08968);
      this.fillPoly(g, [[9, 3], [11, 3], [11, 12], [9, 12]]);
      g.fillRect(7, 12, 6, 2);
    } else if (kind === "obsidianPlate") {
      // Rounded chest plate.
      g.fillStyle(0x2a1f3d);
      this.fillPoly(g, [[4, 5], [16, 5], [17, 9], [14, 9], [14, 13], [6, 13], [6, 9], [3, 9]]);
    } else if (kind === "chainMail") {
      // Ringed mail.
      g.fillStyle(0x90a4ae);
      for (const [cx, cy] of [[5, 5], [10, 5], [15, 5], [5, 10], [10, 10], [15, 10]]) {
        g.fillCircle(cx, cy, 2);
      }
    } else {
      // Leather vest.
      g.fillStyle(0x8d6e63);
      this.fillPoly(g, [[4, 4], [16, 4], [17, 9], [14, 9], [14, 13], [6, 13], [6, 9], [3, 9]]);
    }
  }

  // ---------------------------------------------------------------------------
  // Biome tilemaps (full-size texture with a 16x16 tile grid).
  // ---------------------------------------------------------------------------
  private async buildBiome(sm: SpriteManager, scene: Scene, name: string): Promise<void> {
    const size = 256;
    await sm.makeTexture(`biome_${name}`, size, size, () => this.drawBiome(name));
    void scene; // reserved for future per-tile placement helpers.
  }

  /** Draw a 16x16 tile grid of ground + scattered detail for a biome. */
  private drawBiome(name: string): void {
    const g = this.currentG();
    // Default to obsidian so the value is always assigned even if a new biome is added.
    let base = 0x14141a;
    switch (name) {
      case "obsidian": base = 0x14141a; break; // cracked black glass
      case "ember": base = 0x2a1612; break; // glowing ash
      case "frost": base = 0x15232e; break; // pale ice
      case "wildlands": base = 0x1c2418; break; // mossy earth
    }
    g.fillStyle(base);
    g.fillRect(0, 0, 256, 256);
    // Subtle tile seams + scattered detail for texture.
    const tint: number = name === "obsidian" ? 0x3a2f4d : name === "ember" ? 0xd97b3d : name === "frost" ? 0x8fb7c8 : 0x6f8f5a;
    for (let ty = 0; ty < 16; ty++) {
      for (let tx = 0; tx < 16; tx++) {
        const x = tx * 16 + 2;
        const y = ty * 16 + 2;
        g.fillStyle(tint, 0.18);
        g.fillRect(x, y, 12, 12);
      }
    }
    // Scattered specks (snow/embers/moss) for depth.
    const seed = name === "obsidian" ? 3 : name === "ember" ? 7 : name === "frost" ? 5 : 9;
    g.fillStyle(tint, 0.28);
    let n = 0;
    while (n < seed * 4) {
      const px = ((n * 31 + 7) % 256);
      const py = ((n * 19 + 13) % 256);
      g.fillRect(px, py, n % 2 === 0 ? 2 : 1, n % 2 === 0 ? 2 : 1);
      n++;
    }
  }

  /** The off-scene graphics buffer currently being drawn into (per builder). */
  private currentG(): Phaser.GameObjects.Graphics {
    return this.sm.currentGraphics;
  }
}

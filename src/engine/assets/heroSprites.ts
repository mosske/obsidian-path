import * as Phaser from "phaser";
import { drawParts, part, shadeInt, type PxPart } from "./pixelArt";
import type { SpriteAppearance } from "../entities/player";

/**
 * Player pixel-art sprite catalogue (overhaul M1, §2g).
 *
 * The hero is an upright 32×32 sprite assembled from integer rectangles and
 * outlined through the shared `drawParts` pass — Tibia-style: the body always
 * faces the camera, and horizontal facing is expressed by flipping the sprite,
 * never by rotating it. Appearance (skin tone, hair style/color, facial hair,
 * face variant) re-bakes the texture live from the CharacterCreation choices.
 *
 * Two poses are baked: `hero_idle` (rest stance) and `hero_attack` (raised
 * sword) — the turn system swaps textures for the ~200ms attack beat.
 */

/** Skin shading derived from the chosen skin tone. */
interface SkinSet {
  base: number;
  shade: number;
  highlight: number;
}

function skinSet(skinHex: string): SkinSet {
  const base = parseHex(skinHex, 0xe0ac69);
  return { base, shade: shadeInt(base, -0.25), highlight: shadeInt(base, 0.18) };
}

/** "#rrggbb" -> int; fallback for malformed input. */
function parseHex(hex: string | undefined, fallback: number): number {
  if (!hex || hex[0] !== "#" || hex.length !== 7) return fallback;
  const n = parseInt(hex.slice(1), 16);
  return Number.isNaN(n) ? fallback : n;
}

/** Palette constants for the hero's kit (tunic/belt/boots). */
const TUNIC = 0x4a5568; // slate-blue tunic
const TUNIC_SHADE = 0x3b4453;
const BELT = 0x6b4a2f;
const PANTS = 0x2f3542;
const BOOTS = 0x4a3626;
const STEEL = 0xc8ccd4;
const STEEL_SHADE = 0x9aa0ac;

/** Bake both hero poses under the canonical texture keys. */
export function bakeHeroTextures(scene: Phaser.Scene, appearance: SpriteAppearance): void {
  bakeHero(scene, "hero_idle", appearance, "idle");
  bakeHero(scene, "hero_attack", appearance, "attack");
}

function bakeHero(scene: Phaser.Scene, key: string, appearance: SpriteAppearance, pose: "idle" | "attack"): void {
  const g = scene.make.graphics({ x: 0, y: 0 }, false);
  try {
    drawParts(g, buildHeroParts(appearance, pose));
    void g.generateTexture(key, 32, 32);
  } finally {
    g.destroy();
  }
}

/** Build the hero part list (back-to-front) for a pose. */
export function buildHeroParts(a: SpriteAppearance, pose: "idle" | "attack"): PxPart[] {
  const skin = skinSet(a.skinTone);
  const hair = parseHex(a.hairColor, 0x3a2a1c);
  const hairShade = shadeInt(hair, -0.3);
  const parts: PxPart[] = [];

  // --- Legs + boots -------------------------------------------------------
  parts.push(part(11, 22, 4, 6, PANTS), part(17, 22, 4, 6, PANTS));
  parts.push(part(10, 28, 5, 3, BOOTS), part(17, 28, 5, 3, BOOTS));

  // --- Torso + belt --------------------------------------------------------
  parts.push(part(10, 13, 12, 9, TUNIC));
  parts.push(part(10, 13, 12, 2, shadeInt(TUNIC, 0.15))); // chest highlight
  parts.push(part(10, 20, 12, 2, BELT));

  // --- Arms ----------------------------------------------------------------
  if (pose === "attack") {
    // Left arm rests; right arm raises the sword overhead.
    parts.push(part(7, 14, 3, 7, TUNIC_SHADE), part(7, 21, 3, 2, skin.base));
    parts.push(part(22, 9, 3, 6, TUNIC)); // raised upper arm
    parts.push(part(22, 9, 3, 3, skin.base)); // fist
    parts.push(part(23, 0, 2, 8, STEEL)); // blade
    parts.push(part(23, 0, 1, 8, STEEL_SHADE)); // blade edge
    parts.push(part(21, 7, 6, 2, BELT)); // crossguard
  } else {
    parts.push(part(7, 14, 3, 7, TUNIC_SHADE), part(22, 14, 3, 7, TUNIC_SHADE));
    parts.push(part(7, 21, 3, 2, skin.base), part(22, 21, 3, 2, skin.base));
  }

  // --- Head ----------------------------------------------------------------
  parts.push(part(11, 4, 10, 8, skin.base));
  // Face features (eyes always; mouth/brow per variant).
  parts.push(part(13, 8, 2, 2, 0x1a1a1a), part(17, 8, 2, 2, 0x1a1a1a));
  if (a.face === 1) {
    parts.push(part(13, 11, 6, 1, 0x1a1a1a)); // grin
  } else if (a.face === 2) {
    parts.push(part(12, 7, 3, 1, hairShade), part(17, 7, 3, 1, hairShade)); // stern brows
    parts.push(part(14, 11, 4, 1, 0x1a1a1a)); // flat mouth
  } else {
    parts.push(part(14, 11, 4, 1, skin.shade)); // calm mouth
  }

  // --- Facial hair (men only) ----------------------------------------------
  if (a.sex === "male" && a.facialHair > 0) {
    if (a.facialHair === 1) parts.push(part(13, 10, 6, 1, hair)); // mustache
    else parts.push(part(11, 10, 10, 3, hair), part(12, 12, 8, 1, hairShade)); // beard
  }

  // --- Hair (style-dependent; drawn last so it frames the face) ------------
  switch (a.hairStyle) {
    case 1: // long: cap + falls down the sides
      parts.push(part(10, 3, 12, 4, hair), part(9, 6, 2, 9, hair), part(21, 6, 2, 9, hair));
      parts.push(part(10, 3, 12, 1, hairShade));
      break;
    case 2: // mohawk
      parts.push(part(14, 1, 4, 6, hair), part(14, 1, 4, 1, hairShade));
      break;
    case 3: // bald — nothing on top
      break;
    default: // short cap + sideburns
      parts.push(part(10, 3, 12, 4, hair), part(10, 7, 1, 3, hair), part(21, 7, 1, 3, hair));
      parts.push(part(10, 3, 12, 1, hairShade));
      break;
  }

  return parts;
}
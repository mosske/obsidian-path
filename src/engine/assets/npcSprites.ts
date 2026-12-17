import * as Phaser from "phaser";
import { bakePartsTexture, part, shadeInt, type PxPart } from "./pixelArt";

/**
 * NPC pixel-art sprite catalogue (Part B §2i B3b — proportional NPCs).
 *
 * Same 32×32 / integer-rectangle / `drawParts` outline pipeline as the enemy
 * catalogue, baked through the shared `bakePartsTexture` helper, so townsfolk
 * stand exactly as tall as the hero (32px cell @ 1.5× = 48px on screen).
 * Top-left lighting convention matches the enemies: highlight on the left/top
 * edge, shadow on the right/bottom.
 *
 * Silhouettes are tuned for glance-readability in a crowd:
 *  - vendor  — hooded peddler, warm browns, gold sash, oversized travel pack
 *  - elder   — grey-bearded quest-giver, violet robe, walking staff
 *  - trainer — drill sergeant, crimson leather armor, pauldrons, practice
 *              sword slung across the back, old scar across the brow
 */

export type NpcKind = "vendor" | "questGiver" | "trainer";

/** Texture key for an NPC kind (baked once per scene boot by SiteManager). */
export function npcTextureKey(kind: NpcKind): string {
  return `npc-${kind}`;
}

/** Bake one NPC kind into its nearest-neighbor texture (safe to re-bake). */
export function bakeNpcTexture(scene: Phaser.Scene, kind: NpcKind): void {
  bakePartsTexture(scene, npcTextureKey(kind), npcParts(kind));
}

/** Part list for an NPC kind, back-to-front painter order. */
function npcParts(kind: NpcKind): PxPart[] {
  if (kind === "vendor") return vendorParts();
  if (kind === "trainer") return trainerParts();
  return elderParts();
}

/**
 * Bram the peddler: hooded merchant in warm browns with a gold sash, an
 * oversized travel pack strapped on his back, a coin purse on his hip, and a
 * gold feather tucked in the hood. The pack silhouette keeps him distinct
 * from every other humanoid on screen.
 */
function vendorParts(): PxPart[] {
  const cloak = 0x7a5a3a; // matches the M3 figure's vendor brown
  const deep = shadeInt(cloak, -0.35);
  const light = shadeInt(cloak, 0.18);
  const skin = 0xd9b390;
  const skinDeep = shadeInt(skin, -0.22);
  const gold = 0xd9a441;
  const leather = 0x5a3d26;
  const leatherLight = shadeInt(leather, 0.2);
  return [
    // Travel pack (behind the body — first in paint order).
    part(21, 8, 8, 13, leather),
    part(21, 8, 8, 2, leatherLight), // pack top-light
    part(22, 12, 6, 2, gold), // strap buckle glint
    part(21, 19, 8, 2, shadeInt(leather, -0.3)), // pack bottom shade
    // Cloak / robe.
    part(9, 12, 13, 17, cloak),
    part(9, 12, 2, 17, light), // top-left light: left edge
    part(20, 12, 2, 17, deep), // right shadow
    part(9, 20, 13, 2, gold), // sash
    part(9, 27, 13, 2, deep), // hem
    // Boots.
    part(10, 29, 5, 2, 0x3a2f22),
    part(16, 29, 5, 2, 0x3a2f22),
    // Left arm + coin purse at the hip.
    part(6, 15, 3, 8, deep), // sleeve
    part(6, 22, 3, 3, skin), // hand
    part(6, 24, 5, 4, leather), // purse
    part(7, 25, 3, 1, gold), // purse clasp
    // Right arm reaching back to the pack strap.
    part(21, 13, 3, 7, deep),
    // Hood + face.
    part(10, 3, 11, 10, deep), // hood
    part(10, 3, 11, 2, cloak), // hood top-light
    part(12, 6, 7, 6, skin), // face
    part(12, 6, 7, 1, skinDeep), // brow shade
    part(13, 8, 2, 2, 0x2a1f14), // eye
    part(17, 8, 2, 2, 0x2a1f14), // eye
    part(13, 11, 6, 2, 0x8a6f4a), // short beard
    // Gold feather in the hood — the peddler's flourish.
    part(19, 1, 2, 4, gold),
    part(19, 1, 1, 2, shadeInt(gold, 0.25)), // feather highlight
  ];
}

/**
 * Elder Rowan: violet-robed quest-giver with a long grey-white beard (his
 * signature — it reads at a glance in a crowd), a hood, and a knotted
 * walking staff. Mirrors the cultist's staff-on-the-right silhouette but
 * warm and grandfatherly instead of ominous.
 */
function elderParts(): PxPart[] {
  const robe = 0x5a4a7a; // matches the M3 figure's elder violet
  const deep = shadeInt(robe, -0.35);
  const light = shadeInt(robe, 0.18);
  const skin = 0xd9b390;
  const skinDeep = shadeInt(skin, -0.22);
  const beard = 0xd8d2c4; // grey-white
  const beardDeep = shadeInt(beard, -0.25);
  const wood = 0x6b4a2f;
  const woodLight = shadeInt(wood, 0.2);
  return [
    // Walking staff (right side, drawn first so the hand overlaps it).
    part(25, 5, 2, 24, wood),
    part(25, 5, 1, 24, woodLight), // staff top-left light
    part(24, 2, 4, 4, wood), // knotted knob
    part(24, 2, 2, 2, woodLight), // knob highlight
    // Robe.
    part(9, 12, 13, 17, robe),
    part(9, 12, 2, 17, light), // top-left light: left edge
    part(20, 12, 2, 17, deep), // right shadow
    part(9, 27, 13, 2, deep), // hem
    // Boots peeking under the hem.
    part(11, 29, 4, 2, 0x3a2f22),
    part(16, 29, 4, 2, 0x3a2f22),
    // Sleeves: left hangs, right rests on the staff.
    part(6, 14, 3, 9, deep),
    part(22, 13, 3, 8, deep),
    part(23, 20, 3, 3, skin), // hand on the staff
    // Hood.
    part(10, 3, 11, 10, deep),
    part(10, 3, 11, 2, robe), // hood top-light
    part(12, 6, 7, 5, skin), // face
    part(12, 6, 7, 1, skinDeep), // brow shade
    part(13, 7, 2, 2, 0x2a1f14), // eye
    part(17, 7, 2, 2, 0x2a1f14), // eye
    // The long grey beard — covers the lower face, flows to the chest.
    part(11, 10, 9, 8, beard),
    part(11, 10, 9, 1, beardDeep), // shade under the nose
    part(12, 16, 7, 2, beardDeep), // beard-tip shade
    part(15, 11, 1, 6, beardDeep), // centre parting
  ];
}

/**
 * Sergeant Corwin: the tutorial yard's drill sergeant — crimson leather
 * armor with steel pauldrons, a short cropped haircut, an old scar across
 * the brow, and a wooden practice sword slung across his back. The pauldron
 * silhouette + back-sword keep him distinct from the vendor and the elder at
 * a glance.
 */
function trainerParts(): PxPart[] {
  const armor = 0x8a3b2e; // drill crimson leather
  const deep = shadeInt(armor, -0.35);
  const light = shadeInt(armor, 0.18);
  const skin = 0xd9b390;
  const skinDeep = shadeInt(skin, -0.22);
  const leather = 0x5a3d26;
  const hair = 0x4a3524;
  const wood = 0x6b4a2f;
  const woodLight = shadeInt(wood, 0.2);
  const steel = 0x9aa0a8;
  return [
    // Practice sword slung across the back (first in paint order).
    part(22, 1, 3, 15, wood),
    part(22, 1, 1, 15, woodLight), // blade top-left light
    part(20, 7, 7, 2, leather), // crossguard
    part(23, 16, 1, 4, leather), // grip below the guard
    // Torso: crimson leather armor.
    part(9, 12, 13, 14, armor),
    part(9, 12, 2, 14, light), // top-left light: left edge
    part(20, 12, 2, 14, deep), // right shadow
    part(9, 24, 13, 2, leather), // belt
    part(14, 24, 3, 2, steel), // belt buckle
    // Faults / thighs.
    part(10, 26, 5, 3, deep),
    part(16, 26, 5, 3, deep),
    // Boots.
    part(10, 29, 5, 2, 0x3a2f22),
    part(16, 29, 5, 2, 0x3a2f22),
    // Arms + steel pauldrons (the glance-read signature).
    part(6, 12, 4, 4, light), // left pauldron
    part(6, 12, 4, 1, shadeInt(light, 0.25)), // pauldron highlight
    part(21, 12, 4, 4, light), // right pauldron
    part(21, 12, 4, 1, shadeInt(light, 0.25)), // pauldron highlight
    part(7, 16, 3, 7, deep), // left sleeve
    part(7, 23, 3, 3, skin), // left hand
    part(21, 16, 3, 7, deep), // right sleeve
    part(21, 23, 3, 3, skin), // right hand
    // Head: cropped hair, weathered face, old scar across the brow.
    part(10, 2, 11, 4, hair), // cropped hair
    part(10, 2, 11, 1, shadeInt(hair, 0.25)), // hair top-light
    part(11, 5, 9, 7, skin), // face
    part(11, 5, 9, 1, skinDeep), // brow shade
    part(13, 7, 2, 2, 0x2a1f14), // eye
    part(17, 7, 2, 2, 0x2a1f14), // eye
    part(18, 5, 1, 3, skinDeep), // old scar across the brow
    part(13, 10, 5, 1, shadeInt(skin, -0.3)), // mouth (set jaw)
    // Collar.
    part(12, 11, 7, 1, deep),
  ];
}
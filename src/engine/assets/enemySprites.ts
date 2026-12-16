import * as Phaser from "phaser";
import { drawParts, part, shadeInt, type PxPart } from "./pixelArt";

/**
 * Enemy pixel-art sprite catalogue (overhaul M1, §2g).
 *
 * Every flavor is an upright 32×32 pixel sprite assembled from axis-aligned
 * integer rectangles and rendered through the shared `drawParts` outline pass
 * (pixelArt.ts) — no circles, no strokes, no rotation. Silhouettes are tuned
 * to be distinguishable at a glance: quadrupeds (rat/boar/wolf) read low and
 * long, humanoids (brute/cultist/frostWight) read tall, the wraith floats
 * wispy, the imp is small and horned.
 *
 * `palette` from the EnemyType feeds body/accent colors so the table stays the
 * single source of truth for flavor identity.
 */

/** Bake one enemy flavor into a nearest-neighbor texture under `key`. */
export function bakeEnemyTexture(
  scene: Phaser.Scene,
  key: string,
  palette: { body: number; accent: number },
): void {
  const g = scene.make.graphics({ x: 0, y: 0 }, false);
  try {
    drawParts(g, buildEnemyParts(key, palette));
    // generateTexture redraws even when the key exists (verified in Phaser
    // source), so re-baking on scene restart is safe.
    void g.generateTexture(key, 32, 32);
  } finally {
    g.destroy();
  }
}

/** Build the part list for a flavor, back-to-front painter order. */
function buildEnemyParts(key: string, palette: { body: number; accent: number }): PxPart[] {
  switch (key) {
    case "rat":
      return ratParts(palette);
    case "boar":
      return boarParts(palette);
    case "wolf":
      return wolfParts(palette);
    case "wraith":
      return wraithParts(palette);
    case "imp":
      return impParts(palette);
    case "frostWight":
      return frostWightParts(palette);
    case "brute":
      return bruteParts(palette);
    case "cultist":
      return cultistParts(palette);
    case "dummy":
      return dummyParts(palette);
    default:
      // Unknown flavor: a neutral slate blob so something always renders.
      return [part(9, 10, 14, 16, palette.body), part(12, 13, 3, 3, palette.accent)];
  }
}

// --- Natural-world beasts (quadruped silhouettes) --------------------------

/** Rat: small, low, long tail, pink ears/nose — the classic starter foe. */
function ratParts(p: { body: number; accent: number }): PxPart[] {
  const dark = shadeInt(p.body, -0.35);
  return [
    part(1, 19, 9, 2, dark), // tail (drawn first: behind the body)
    part(8, 16, 15, 8, p.body), // body
    part(8, 16, 15, 3, shadeInt(p.body, 0.12)), // back highlight
    part(20, 13, 9, 8, p.body), // head
    part(21, 10, 3, 3, p.accent), // ear
    part(25, 10, 3, 3, p.accent), // ear
    part(24, 15, 2, 2, 0x1a1a1a), // eye
    part(28, 17, 2, 2, p.accent), // nose
    part(10, 24, 3, 4, dark), // leg
    part(15, 24, 3, 4, dark), // leg
    part(19, 24, 3, 4, dark), // leg
  ];
}

/** Boar: barrel-bodied, low-slung, white tusks, short bristle mane. */
function boarParts(p: { body: number; accent: number }): PxPart[] {
  const dark = shadeInt(p.body, -0.3);
  return [
    part(3, 15, 3, 2, dark), // tail
    part(6, 13, 17, 11, p.body), // barrel body
    part(6, 13, 17, 3, shadeInt(p.body, 0.15)), // mane/back highlight
    part(21, 15, 9, 9, p.body), // head
    part(22, 12, 3, 3, dark), // ear
    part(25, 17, 2, 2, 0x1a1a1a), // eye
    part(28, 19, 3, 5, p.accent), // snout
    part(27, 24, 2, 3, 0xe8e2d0), // tusk
    part(8, 24, 3, 5, dark), // leg
    part(12, 24, 3, 5, dark), // leg
    part(17, 24, 3, 5, dark), // leg
    part(21, 24, 3, 5, dark), // leg
  ];
}

/** Wolf: lean gray frame, pointed ears, bushy tail, bared-snout accent. */
function wolfParts(p: { body: number; accent: number }): PxPart[] {
  const dark = shadeInt(p.body, -0.3);
  return [
    part(3, 13, 5, 3, p.body), // bushy tail
    part(3, 15, 3, 2, dark), // tail tip
    part(7, 14, 15, 9, p.body), // body
    part(7, 14, 15, 2, shadeInt(p.body, 0.15)), // back highlight
    part(20, 11, 9, 9, p.body), // head
    part(21, 7, 3, 4, dark), // ear
    part(25, 7, 3, 4, dark), // ear
    part(24, 13, 2, 2, 0xf2c14e), // eye (amber)
    part(28, 16, 3, 3, shadeInt(p.body, -0.45)), // snout
    part(26, 19, 4, 2, p.accent), // chest ruff
    part(9, 23, 3, 6, dark), // leg
    part(13, 23, 3, 6, dark), // leg
    part(17, 23, 3, 6, dark), // leg
    part(20, 23, 3, 6, dark), // leg
  ];
}

// --- Veil-corrupted / monstrous flavors ------------------------------------

/** Wraith: floating hooded specter — dark robe, glowing eyes, wispy hem. */
function wraithParts(p: { body: number; accent: number }): PxPart[] {
  const deep = shadeInt(p.body, -0.4);
  return [
    part(7, 13, 3, 9, deep), // left sleeve
    part(22, 13, 3, 9, deep), // right sleeve
    part(10, 10, 12, 16, p.body), // robe
    part(10, 10, 12, 2, p.accent), // shoulder trim
    part(11, 26, 10, 3, deep), // robe hem shadow
    part(12, 29, 2, 2, deep), // wisp
    part(16, 29, 2, 3, deep), // wisp
    part(20, 29, 2, 2, deep), // wisp
    part(11, 5, 10, 8, deep), // hood
    part(13, 8, 6, 5, 0x0a0812), // face shadow
    part(13, 9, 2, 2, p.accent), // eye glow
    part(17, 9, 2, 2, p.accent), // eye glow
  ];
}

/** Imp: small horned demon — bat wings, ember eyes, forked tail. */
function impParts(p: { body: number; accent: number }): PxPart[] {
  const dark = shadeInt(p.body, -0.35);
  return [
    part(5, 12, 6, 8, dark), // left wing
    part(21, 12, 6, 8, dark), // right wing
    part(21, 23, 6, 2, dark), // tail sweep
    part(25, 20, 2, 5, dark), // tail tip
    part(11, 16, 10, 9, p.body), // body
    part(13, 18, 6, 5, p.accent), // belly
    part(11, 8, 10, 8, p.body), // head
    part(11, 4, 3, 4, p.accent), // horn
    part(18, 4, 3, 4, p.accent), // horn
    part(13, 10, 2, 2, 0xf2c14e), // eye
    part(17, 10, 2, 2, 0xf2c14e), // eye
    part(13, 13, 6, 1, dark), // grin
    part(12, 25, 3, 4, dark), // leg
    part(17, 25, 3, 4, dark), // leg
  ];
}

/** Frost Wight: ragged icy humanoid — pale cloak, glowing white eyes, spikes. */
function frostWightParts(p: { body: number; accent: number }): PxPart[] {
  const deep = shadeInt(p.body, -0.3);
  return [
    part(6, 14, 3, 10, deep), // left arm
    part(23, 14, 3, 10, deep), // right arm
    part(9, 12, 14, 14, p.body), // cloak
    part(9, 10, 2, 4, p.accent), // shoulder spike
    part(21, 10, 2, 4, p.accent), // shoulder spike
    part(9, 26, 3, 3, deep), // ragged hem
    part(14, 26, 4, 4, deep), // ragged hem
    part(19, 26, 3, 3, deep), // ragged hem
    part(12, 4, 8, 8, p.body), // head
    part(11, 3, 10, 2, p.accent), // hood rim
    part(13, 7, 2, 2, 0xffffff), // eye glow
    part(17, 7, 2, 2, 0xffffff), // eye glow
    part(14, 10, 4, 1, deep), // mouth shadow
  ];
}

/** Brute: broad-shouldered humanoid — massive arms, heavy brow, red eyes. */
function bruteParts(p: { body: number; accent: number }): PxPart[] {
  const dark = shadeInt(p.body, -0.3);
  return [
    part(10, 24, 5, 6, dark), // leg
    part(17, 24, 5, 6, dark), // leg
    part(4, 12, 4, 12, p.body), // left arm (massive)
    part(24, 12, 4, 12, p.body), // right arm (massive)
    part(4, 23, 4, 3, shadeInt(p.body, 0.2)), // left fist
    part(24, 23, 4, 3, shadeInt(p.body, 0.2)), // right fist
    part(8, 12, 16, 12, p.body), // torso
    part(7, 11, 5, 3, p.accent), // shoulder plate
    part(20, 11, 5, 3, p.accent), // shoulder plate
    part(8, 21, 16, 2, p.accent), // belt
    part(12, 4, 8, 8, p.body), // head
    part(12, 5, 8, 1, dark), // heavy brow
    part(13, 7, 2, 2, 0xd94f3d), // eye
    part(17, 7, 2, 2, 0xd94f3d), // eye
  ];
}

/** Cultist: hooded robed figure with an ember-tipped staff — the spellcaster. */
function cultistParts(p: { body: number; accent: number }): PxPart[] {
  const deep = shadeInt(p.body, -0.35);
  return [
    part(25, 6, 2, 22, 0x6b4a2f), // staff shaft
    part(24, 3, 4, 4, p.accent), // staff orb (ember)
    part(7, 14, 3, 9, deep), // left sleeve
    part(10, 12, 12, 16, p.body), // robe
    part(10, 19, 12, 2, p.accent), // sash
    part(10, 28, 12, 2, deep), // robe hem
    part(11, 5, 10, 9, deep), // hood
    part(13, 8, 6, 5, 0x0a0812), // face shadow
    part(14, 9, 1, 2, 0xff6a3d), // eye ember
    part(17, 9, 1, 2, 0xff6a3d), // eye ember
  ];
}

/**
 * Training dummy (B3b): wooden post + crossbar, straw head with a stitched
 * face, a red target ring painted on the straw belly, and a frayed straw
 * skirt planted in a dirt mound. The tutorial's practice target — high-
 * contrast silhouette (the old default grey blob read as terrain clutter).
 */
function dummyParts(p: { body: number; accent: number }): PxPart[] {
  const dark = shadeInt(p.body, -0.32);
  const light = shadeInt(p.body, 0.16);
  const wood = 0x6b4a2f;
  const woodDark = shadeInt(wood, -0.35);
  return [
    part(9, 28, 15, 3, 0x5a4a32), // dirt mound the post is planted in
    part(15, 6, 3, 23, wood), // central post
    part(15, 6, 1, 23, woodDark), // post shade (top-left light convention)
    part(9, 11, 15, 11, p.body), // straw torso bundle
    part(9, 11, 15, 2, light), // shoulder highlight
    // Painted target ring on the belly — reads "practice here" at a glance.
    part(11, 15, 11, 7, 0xb8352e), // outer red ring
    part(13, 16, 7, 5, 0xe8e2d0), // white middle ring
    part(15, 17, 3, 3, 0xb8352e), // red bullseye
    part(10, 22, 13, 2, dark), // straw tie band above the skirt
    // Frayed straw skirt.
    part(10, 24, 2, 5, dark),
    part(14, 24, 2, 4, p.body),
    part(18, 24, 2, 5, dark),
    part(21, 24, 2, 4, light),
    // Crossbar ("arms") tied across the chest.
    part(7, 12, 19, 3, wood),
    part(7, 12, 19, 1, woodDark), // crossbar shade
    // Straw head with a stitched face + tufts.
    part(12, 1, 2, 3, dark), // tuft
    part(16, 0, 2, 4, dark), // tuft
    part(19, 2, 2, 2, accentTuft(p.accent)),
    part(11, 3, 10, 9, p.body),
    part(11, 3, 10, 2, light), // crown highlight
    part(13, 6, 2, 2, 0x1a1a1a), // stitched eye
    part(17, 6, 2, 2, 0x1a1a1a), // stitched eye
    part(13, 9, 6, 1, dark), // stitched mouth
  ];
}

/** Tuft tint helper — the dummy's accent is dark straw; keep it warm. */
function accentTuft(accent: number): number {
  return shadeInt(accent, 0.1);
}

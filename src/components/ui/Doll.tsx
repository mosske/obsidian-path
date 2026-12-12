"use client";

/**
 * Paper-doll avatar — a pure-CSS pixel-ish rendering of the character's
 * appearance, shared by the creation screen's preview and the character
 * sheet's paper doll. Placeholder art: final pixel sheets will key off the
 * same Appearance fields (skinTone / hairStyle / hairColor / facialHair /
 * face), so swapping this renderer for sprite frames later touches nothing
 * else.
 *
 * Milestone 5 (§2h) adds **equipped-gear visuals**: when `weapon` / `armor` /
 * `helm` templates are passed, the doll visibly renders them — a helm cap over
 * the head, an armor plate + shoulder pads over the torso, and the weapon held
 * in the right hand (bow / staff / mace / sword picked from the template). The
 * overlays are derived purely from the item templates' `color` + name, so the
 * doll re-bakes itself whenever the equipped items change. Creation-screen
 * previews simply omit them.
 *
 * Deterministic from props — no state, no effects.
 */
import type { ReactNode } from "react";
import type { Appearance } from "@/engine/gameState/character";
import type { ItemDef } from "@/engine/items/item";

/** Tunic grey — mirrors the in-game sprite's clothing tone. */
const TUNIC = "#2a2a33";
const TUNIC_DARK = "#1c1c24";
const EYE = "#e8f0ff"; // frost-white, matching the sprite's eyes
const WOOD = "#6e5a3a"; // staff / mace hafts
const GRIP = "#5b3a29";
const BRASS = "#8a6a3a";

/** Which silhouette a weapon template should draw. */
type WeaponShape = "bow" | "staff" | "mace" | "sword";

/**
 * Classify a weapon template into a doll silhouette. Bows/staves are ranged
 * (name tells bow vs staff; any other ranged weapon is a storm-rod/staff);
 * maces get a club head; everything melee is a sword. Pure display heuristic —
 * the data model stays authoritative for damage.
 */
function weaponShape(weapon: ItemDef): WeaponShape {
  const name = weapon.name ?? "";
  if (/bow/i.test(name)) return "bow";
  if (/staff/i.test(name)) return "staff";
  if (weapon.attackKind === "ranged") return "staff"; // stormcaller & friends
  if (/mace|club|hammer/i.test(name)) return "mace";
  return "sword";
}

/** The held-weapon silhouette, drawn inside a right-hand container of size `s`. */
function renderWeapon(weapon: ItemDef, s: number): ReactNode {
  const c = weapon.color;
  const line = Math.max(2, s * 0.03);
  switch (weaponShape(weapon)) {
    case "bow":
      return (
        <>
          {/* Stave: a right-facing C (ellipse with the left edge knocked out). */}
          <div
            className="absolute"
            style={{
              right: 0,
              top: 0,
              width: s * 0.17,
              height: "100%",
              border: `${line}px solid ${c}`,
              borderLeftColor: "transparent",
              borderRadius: "50%",
            }}
          />
          {/* Bowstring across the opening. */}
          <div
            className="absolute"
            style={{
              right: s * 0.15,
              top: line,
              width: 1.5,
              height: `calc(100% - ${line * 2}px)`,
              backgroundColor: "rgba(235,235,235,0.85)",
            }}
          />
        </>
      );
    case "staff":
      return (
        <>
          {/* Haft. */}
          <div
            className="absolute"
            style={{
              right: s * 0.075,
              top: s * 0.13,
              width: s * 0.05,
              height: "84%",
              backgroundColor: WOOD,
              borderRadius: s * 0.02,
            }}
          />
          {/* Charged orb at the tip (glows in the weapon's flavor color). */}
          <div
            className="absolute"
            style={{
              right: s * 0.025,
              top: 0,
              width: s * 0.15,
              height: s * 0.15,
              borderRadius: "50%",
              backgroundColor: c,
              boxShadow: `0 0 ${s * 0.09}px ${c}`,
            }}
          />
        </>
      );
    case "mace":
      return (
        <>
          {/* Haft. */}
          <div
            className="absolute"
            style={{
              right: s * 0.075,
              top: s * 0.3,
              width: s * 0.05,
              height: "66%",
              backgroundColor: WOOD,
              borderRadius: s * 0.02,
            }}
          />
          {/* Flanged head. */}
          <div
            className="absolute"
            style={{
              right: s * 0.015,
              top: s * 0.12,
              width: s * 0.17,
              height: s * 0.2,
              borderRadius: s * 0.05,
              backgroundColor: c,
              boxShadow: "inset 0 0 0 2px rgba(0,0,0,0.25)",
            }}
          />
        </>
      );
    default:
      // Sword: upright blade, crossguard, grip, pommel.
      return (
        <>
          <div
            className="absolute"
            style={{
              right: s * 0.075,
              top: 0,
              width: s * 0.05,
              height: "70%",
              backgroundColor: c,
              borderRadius: `${s * 0.02}px ${s * 0.02}px 0 0`,
            }}
          />
          {/* Edge highlight. */}
          <div
            className="absolute"
            style={{
              right: s * 0.098,
              top: "5%",
              width: Math.max(1, s * 0.012),
              height: "62%",
              backgroundColor: "rgba(255,255,255,0.55)",
            }}
          />
          {/* Crossguard. */}
          <div
            className="absolute"
            style={{
              right: 0,
              top: "69%",
              width: s * 0.2,
              height: s * 0.045,
              backgroundColor: BRASS,
              borderRadius: s * 0.02,
            }}
          />
          {/* Grip. */}
          <div
            className="absolute"
            style={{
              right: s * 0.077,
              top: "73%",
              width: s * 0.046,
              height: "18%",
              backgroundColor: GRIP,
            }}
          />
          {/* Pommel. */}
          <div
            className="absolute"
            style={{
              right: s * 0.072,
              top: "91%",
              width: s * 0.056,
              height: s * 0.056,
              borderRadius: "50%",
              backgroundColor: BRASS,
            }}
          />
        </>
      );
  }
}

export function Doll({
  appearance,
  size = 96,
  className,
  weapon,
  armor,
  helm,
}: {
  appearance: Appearance;
  /** Doll width in px; height derives from it. */
  size?: number;
  className?: string;
  /** Equipped weapon template (drawn in the right hand), if any. */
  weapon?: ItemDef | null;
  /** Equipped armor template (drawn over the torso), if any. */
  armor?: ItemDef | null;
  /** Equipped helm template (drawn over the head), if any. */
  helm?: ItemDef | null;
}) {
  const a = appearance;
  const male = a.sex === "male";
  const s = size;

  // Head geometry (mirrors drawPlayerFrame's proportions).
  const headW = s * 0.5;
  const headH = s * 0.5;
  const headX = (s - headW) / 2;

  // Torso geometry (shared by the body and the armor overlay).
  const torsoW = s * 0.62;
  const torsoH = s * 0.52;
  const torsoLeft = (s - torsoW) / 2;
  const torsoTop = headH + s * 0.03;

  return (
    <div
      className={`relative select-none ${className ?? ""}`}
      style={{ width: s, height: s * 1.4 }}
      aria-hidden
    >
      {/* --- Head --- */}
      <div
        className="absolute"
        style={{
          left: headX,
          top: 0,
          width: headW,
          height: headH,
          backgroundColor: a.skinTone,
          borderRadius: s * 0.04,
        }}
      >
        {/* Hair by style: 0 short cap, 1 long (cap + side curtains),
            2 mohawk strip, 3 bald (nothing). */}
        {(a.hairStyle === 0 || a.hairStyle === 1) && (
          <div
            className="absolute"
            style={{
              left: 0,
              top: 0,
              width: "100%",
              height: "24%",
              backgroundColor: a.hairColor,
              borderRadius: `${s * 0.04}px ${s * 0.04}px 0 0`,
            }}
          />
        )}
        {a.hairStyle === 1 && (
          <>
            <div
              className="absolute"
              style={{
                left: 0,
                top: "20%",
                width: "14%",
                height: "55%",
                backgroundColor: a.hairColor,
              }}
            />
            <div
              className="absolute"
              style={{
                right: 0,
                top: "20%",
                width: "14%",
                height: "55%",
                backgroundColor: a.hairColor,
              }}
            />
          </>
        )}
        {a.hairStyle === 2 && (
          <div
            className="absolute"
            style={{
              left: "34%",
              top: -s * 0.04,
              width: "32%",
              height: "30%",
              backgroundColor: a.hairColor,
            }}
          />
        )}

        {/* Eyes — frost-white dots. */}
        <div
          className="absolute"
          style={{
            left: "24%",
            top: "46%",
            width: s * 0.06,
            height: s * 0.06,
            backgroundColor: EYE,
          }}
        />
        <div
          className="absolute"
          style={{
            right: "24%",
            top: "46%",
            width: s * 0.06,
            height: s * 0.06,
            backgroundColor: EYE,
          }}
        />

        {/* Mouth by face variant: 0 calm (thin), 1 grin (wide), 2 stern (flat + brow). */}
        {a.face === 1 ? (
          <div
            className="absolute"
            style={{
              left: "30%",
              top: "68%",
              width: "40%",
              height: s * 0.05,
              backgroundColor: "#1a1a1f",
              borderRadius: s * 0.02,
            }}
          />
        ) : (
          <div
            className="absolute"
            style={{
              left: a.face === 2 ? "26%" : "36%",
              top: a.face === 2 ? "64%" : "70%",
              width: a.face === 2 ? "48%" : "28%",
              height: s * 0.03,
              backgroundColor: "#1a1a1f",
            }}
          />
        )}

        {/* Facial hair — men only (the sprite ignores it for women too). */}
        {male && a.facialHair === 1 && (
          <div
            className="absolute"
            style={{
              left: "30%",
              top: "62%",
              width: "40%",
              height: s * 0.05,
              backgroundColor: a.hairColor,
            }}
          />
        )}
        {male && a.facialHair === 2 && (
          <div
            className="absolute"
            style={{
              left: "20%",
              top: "72%",
              width: "60%",
              height: "26%",
              backgroundColor: a.hairColor,
              borderRadius: `0 0 ${s * 0.05}px ${s * 0.05}px`,
            }}
          />
        )}
      </div>

      {/* --- Torso --- */}
      <div
        className="absolute"
        style={{
          left: torsoLeft,
          top: torsoTop,
          width: torsoW,
          height: torsoH,
          backgroundColor: TUNIC,
          borderRadius: s * 0.03,
        }}
      >
        {/* Belt line. */}
        <div
          className="absolute"
          style={{
            left: 0,
            bottom: "18%",
            width: "100%",
            height: s * 0.05,
            backgroundColor: TUNIC_DARK,
          }}
        />
      </div>

      {/* --- Arms (tunic sleeves + skin hands) --- */}
      <div
        className="absolute"
        style={{
          left: torsoLeft - s * 0.12,
          top: headH + s * 0.06,
          width: s * 0.1,
          height: s * 0.34,
          backgroundColor: TUNIC,
        }}
      />
      <div
        className="absolute"
        style={{
          right: torsoLeft - s * 0.12,
          top: headH + s * 0.06,
          width: s * 0.1,
          height: s * 0.34,
          backgroundColor: TUNIC,
        }}
      />
      <div
        className="absolute"
        style={{
          left: torsoLeft - s * 0.12,
          top: headH + s * 0.4,
          width: s * 0.1,
          height: s * 0.08,
          backgroundColor: a.skinTone,
        }}
      />
      <div
        className="absolute"
        style={{
          right: torsoLeft - s * 0.12,
          top: headH + s * 0.4,
          width: s * 0.1,
          height: s * 0.08,
          backgroundColor: a.skinTone,
        }}
      />

      {/* --- Legs --- */}
      <div
        className="absolute"
        style={{
          left: (s - s * 0.44) / 2,
          top: headH + s * 0.57,
          width: s * 0.16,
          height: s * 0.28,
          backgroundColor: TUNIC_DARK,
        }}
      />
      <div
        className="absolute"
        style={{
          right: (s - s * 0.44) / 2,
          top: headH + s * 0.57,
          width: s * 0.16,
          height: s * 0.28,
          backgroundColor: TUNIC_DARK,
        }}
      />

      {/* --- Equipped gear (M5) — drawn last so they sit on top of the body --- */}

      {/* Armor plate + shoulder pads over the torso. */}
      {armor && (
        <div
          className="absolute"
          style={{ left: torsoLeft, top: torsoTop, width: torsoW, height: torsoH }}
        >
          <div
            className="absolute inset-0"
            style={{ backgroundColor: armor.color, borderRadius: s * 0.03 }}
          />
          {/* Chest plate highlight. */}
          <div
            className="absolute"
            style={{
              left: "18%",
              top: "10%",
              width: "64%",
              height: "46%",
              backgroundColor: "rgba(255,255,255,0.18)",
              borderRadius: s * 0.02,
            }}
          />
          {/* Center seam. */}
          <div
            className="absolute"
            style={{
              left: "48%",
              top: 0,
              width: "4%",
              height: "100%",
              backgroundColor: "rgba(0,0,0,0.25)",
            }}
          />
          {/* Belt. */}
          <div
            className="absolute"
            style={{
              left: 0,
              bottom: "14%",
              width: "100%",
              height: s * 0.05,
              backgroundColor: "rgba(0,0,0,0.35)",
            }}
          />
          {/* Shoulder pads. */}
          <div
            className="absolute"
            style={{
              left: -s * 0.07,
              top: 0,
              width: s * 0.17,
              height: s * 0.13,
              backgroundColor: armor.color,
              filter: "brightness(0.85)",
              borderRadius: `${s * 0.06}px 0 0 ${s * 0.02}px`,
            }}
          />
          <div
            className="absolute"
            style={{
              right: -s * 0.07,
              top: 0,
              width: s * 0.17,
              height: s * 0.13,
              backgroundColor: armor.color,
              filter: "brightness(0.85)",
              borderRadius: `0 ${s * 0.06}px ${s * 0.02}px 0`,
            }}
          />
        </div>
      )}

      {/* Helm cap over the head (dome + brim + nose guard). */}
      {helm && (
        <div
          className="absolute"
          style={{
            left: headX - s * 0.03,
            top: -s * 0.02,
            width: headW + s * 0.06,
            height: headH * 0.52,
          }}
        >
          <div
            className="absolute inset-0"
            style={{
              backgroundColor: helm.color,
              borderRadius: `${s * 0.12}px ${s * 0.12}px 0 0`,
            }}
          />
          {/* Dome highlight. */}
          <div
            className="absolute"
            style={{
              left: "16%",
              top: "12%",
              width: "30%",
              height: "38%",
              backgroundColor: "rgba(255,255,255,0.28)",
              borderRadius: "50%",
            }}
          />
          {/* Brim. */}
          <div
            className="absolute"
            style={{
              left: -s * 0.02,
              bottom: 0,
              width: "calc(100% + s*0.04)",
              height: s * 0.05,
              backgroundColor: helm.color,
              filter: "brightness(0.7)",
            }}
          />
          {/* Nose guard. */}
          <div
            className="absolute"
            style={{
              left: "46%",
              top: "55%",
              width: "8%",
              height: "60%",
              backgroundColor: helm.color,
              filter: "brightness(0.8)",
            }}
          />
        </div>
      )}

      {/* Weapon held in the right hand. */}
      {weapon && (
        <div
          className="absolute"
          style={{ right: 0, top: s * 0.26, width: s * 0.24, height: s * 0.76 }}
        >
          {renderWeapon(weapon, s)}
        </div>
      )}
    </div>
  );
}
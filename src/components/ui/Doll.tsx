"use client";

/**
 * Paper-doll avatar — a pure-CSS pixel-ish rendering of the character's
 * appearance, shared by the creation screen's preview and the character
 * sheet's paper doll. Placeholder art: final pixel sheets will key off the
 * same Appearance fields (skinTone / hairStyle / hairColor / facialHair /
 * face), so swapping this renderer for sprite frames later touches nothing
 * else.
 *
 * Deterministic from `appearance` — no state, no effects.
 */
import type { Appearance } from "@/engine/gameState/character";

/** Tunic grey — mirrors the in-game sprite's clothing tone. */
const TUNIC = "#2a2a33";
const TUNIC_DARK = "#1c1c24";
const EYE = "#e8f0ff"; // frost-white, matching the sprite's eyes

export function Doll({
  appearance,
  size = 96,
  className,
}: {
  appearance: Appearance;
  /** Doll width in px; height derives from it. */
  size?: number;
  className?: string;
}) {
  const a = appearance;
  const male = a.sex === "male";
  const s = size;

  // Head geometry (mirrors drawPlayerFrame's proportions).
  const headW = s * 0.5;
  const headH = s * 0.5;
  const headX = (s - headW) / 2;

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
          left: (s - s * 0.62) / 2,
          top: headH + s * 0.03,
          width: s * 0.62,
          height: s * 0.52,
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
          left: (s - s * 0.62) / 2 - s * 0.12,
          top: headH + s * 0.06,
          width: s * 0.1,
          height: s * 0.34,
          backgroundColor: TUNIC,
        }}
      />
      <div
        className="absolute"
        style={{
          right: (s - s * 0.62) / 2 - s * 0.12,
          top: headH + s * 0.06,
          width: s * 0.1,
          height: s * 0.34,
          backgroundColor: TUNIC,
        }}
      />
      <div
        className="absolute"
        style={{
          left: (s - s * 0.62) / 2 - s * 0.12,
          top: headH + s * 0.4,
          width: s * 0.1,
          height: s * 0.08,
          backgroundColor: a.skinTone,
        }}
      />
      <div
        className="absolute"
        style={{
          right: (s - s * 0.62) / 2 - s * 0.12,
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
    </div>
  );
}
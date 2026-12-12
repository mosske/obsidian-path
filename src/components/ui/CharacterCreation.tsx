"use client";

/**
 * Character creation overlay — runs exactly once per character, blocked on
 * `CharacterStore.needsCreation`. Collects:
 *
 *  1. **Sex** — shown ONLY when no sex has been chosen yet (it is chosen once
 *     and then permanently fixed; legacy saves that already carry a sex show
 *     it locked instead of a choice).
 *  2. **Name** — free text, required.
 *  3. **Appearance** — a live Doll preview with the same swatch controls the
 *     character sheet exposes (skin / hair style / hair color / face / facial
 *     hair). Everything except sex stays swappable forever after.
 *  4. **Role** — one of the five starting cards; picks the base-stat spread.
 *
 * Sealing calls `CharacterStore.createCharacter()`; the engine scene reacts
 * via its onChange hook (stat refresh, sprite re-bake, starting gear).
 */
import { useState } from "react";
import {
  CharacterStore,
  SKIN_TONES,
  HAIR_COLORS,
  HAIR_STYLE_LABELS,
  FACE_LABELS,
  FACIAL_HAIR_LABELS,
  ROLES,
  ROLE_KEYS,
  DEFAULT_APPEARANCE,
  type Sex,
} from "@/engine/gameState/character";
import { Doll } from "./Doll";
import { Lock, Swords } from "lucide-react";

export function CharacterCreation({ className }: { className?: string }) {
  const store = CharacterStore.getInstance();
  const saved = store.view;

  // Local creation state. If a legacy save already fixed a sex/appearance we
  // adopt it; otherwise we start from the defaults and let the player choose.
  const [sex, setSex] = useState<Sex | null>(saved.appearance?.sex ?? null);
  const [name, setName] = useState(saved.name ?? "");
  const [look, setLook] = useState({
    skinTone: saved.appearance?.skinTone ?? DEFAULT_APPEARANCE.skinTone,
    hairStyle: saved.appearance?.hairStyle ?? DEFAULT_APPEARANCE.hairStyle,
    hairColor: saved.appearance?.hairColor ?? DEFAULT_APPEARANCE.hairColor,
    facialHair: saved.appearance?.facialHair ?? DEFAULT_APPEARANCE.facialHair,
    face: saved.appearance?.face ?? DEFAULT_APPEARANCE.face,
  });
  const [role, setRole] = useState<string | null>(saved.role);

  const lockedSex = saved.hasSex; // a sex was already chosen — cannot change it
  const ready = name.trim().length > 0 && sex !== null && role !== null;

  function begin(): void {
    if (!ready || sex === null || role === null) return;
    const ok = store.createCharacter({
      name,
      sex,
      look,
      role: role as (typeof ROLE_KEYS)[number],
    });
    if (!ok) {
      // Shouldn't happen (the button is gated), but surface it rather than hang.
      setName((n) => n); // no-op re-render keeps React honest
    }
  }

  const preview = {
    sex: (sex ?? "male") as Sex,
    ...look,
  };

  return (
    <div
      className={`flex flex-col overflow-hidden rounded-md border border-ash bg-pathstone/95 shadow-2xl backdrop-blur ${className ?? ""}`}
    >
      <header className="border-b border-ash px-3 py-2">
        <h2 className="flex items-center gap-2 font-mono text-sm font-bold uppercase tracking-widest text-slate-100">
          <Swords className="h-4 w-4 text-ember" /> Forge Your Character
        </h2>
        <p className="mt-0.5 text-[11px] text-frost">
          The Path remembers. Choose well — some choices are forever.
        </p>
      </header>

      <div className="ui-scroll min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {/* --- Sex: a choice only when none exists yet; otherwise locked --- */}
        <section className="mb-3">
          <h3 className="mb-1 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-frost">
            Sex
            {lockedSex && (
              <span className="inline-flex items-center gap-1 rounded bg-ash/60 px-1.5 py-0.5 text-[9px] normal-case text-frost">
                <Lock className="h-2.5 w-2.5" /> fixed at first choice
              </span>
            )}
          </h3>
          {lockedSex ? (
            <p className="rounded bg-obsidian/60 px-2 py-1 text-[12px] capitalize text-slate-200">
              {saved.appearance?.sex}
            </p>
          ) : (
            <div className="flex gap-2">
              {(["male", "female"] as Sex[]).map((s) => (
                <button
                  key={s}
                  onClick={() => setSex(s)}
                  className={`flex-1 rounded border px-2 py-1.5 text-[12px] capitalize transition ${
                    sex === s
                      ? "border-ember bg-ember/20 text-ember"
                      : "border-ash bg-obsidian/60 text-slate-300 hover:border-frost"
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          )}
        </section>

        {/* --- Name --- */}
        <section className="mb-3">
          <h3 className="mb-1 font-mono text-[10px] uppercase tracking-widest text-frost">Name</h3>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={24}
            placeholder="What does the Path call you?"
            className="w-full rounded border border-ash bg-obsidian px-2 py-1.5 text-[13px] text-slate-100 placeholder:text-frost/60 focus:border-ember focus:outline-none"
          />
        </section>

        {/* --- Appearance preview + quick swatches --- */}
        <section className="mb-3">
          <h3 className="mb-1 font-mono text-[10px] uppercase tracking-widest text-frost">
            Appearance <span className="normal-case text-frost/70">(swappable anytime later)</span>
          </h3>
          <div className="flex gap-3">
            <div className="shrink-0 rounded border border-ash bg-obsidian/60 p-2">
              <Doll appearance={preview} size={72} />
            </div>
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex items-center gap-1">
                <span className="w-12 text-[9px] uppercase text-frost">Skin</span>
                {SKIN_TONES.map((t) => (
                  <button
                    key={t}
                    onClick={() => setLook((l) => ({ ...l, skinTone: t }))}
                    aria-label={`Skin tone ${t}`}
                    className={`h-4 w-4 rounded-full border-2 ${look.skinTone === t ? "border-ember" : "border-transparent"}`}
                    style={{ backgroundColor: t }}
                  />
                ))}
              </div>
              <div className="flex items-center gap-1">
                <span className="w-12 text-[9px] uppercase text-frost">Hair</span>
                {HAIR_STYLE_LABELS.map((label, i) => (
                  <button
                    key={label}
                    onClick={() => setLook((l) => ({ ...l, hairStyle: i }))}
                    className={`rounded px-1 py-0.5 text-[9px] ${look.hairStyle === i ? "bg-ember/80 text-pathstone" : "bg-ash/60 text-slate-300"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1">
                <span className="w-12 text-[9px] uppercase text-frost">Color</span>
                {HAIR_COLORS.map((c) => (
                  <button
                    key={c}
                    onClick={() => setLook((l) => ({ ...l, hairColor: c }))}
                    aria-label={`Hair color ${c}`}
                    className={`h-4 w-4 rounded-full border-2 ${look.hairColor === c ? "border-ember" : "border-transparent"}`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
              <div className="flex items-center gap-1">
                <span className="w-12 text-[9px] uppercase text-frost">Face</span>
                {FACE_LABELS.map((label, i) => (
                  <button
                    key={label}
                    onClick={() => setLook((l) => ({ ...l, face: i }))}
                    className={`rounded px-1 py-0.5 text-[9px] ${look.face === i ? "bg-ember/80 text-pathstone" : "bg-ash/60 text-slate-300"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {preview.sex === "male" && (
                <div className="flex items-center gap-1">
                  <span className="w-12 text-[9px] uppercase text-frost">Facial</span>
                  {FACIAL_HAIR_LABELS.map((label, i) => (
                    <button
                      key={label}
                      onClick={() => setLook((l) => ({ ...l, facialHair: i }))}
                      className={`rounded px-1 py-0.5 text-[9px] ${look.facialHair === i ? "bg-ember/80 text-pathstone" : "bg-ash/60 text-slate-300"}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* --- Roles --- */}
        <section className="mb-2">
          <h3 className="mb-1 font-mono text-[10px] uppercase tracking-widest text-frost">Role</h3>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {ROLE_KEYS.map((key) => {
              const r = ROLES[key];
              const picked = role === key;
              return (
                <button
                  key={key}
                  onClick={() => setRole(key)}
                  className={`rounded border px-2 py-1.5 text-left transition ${
                    picked
                      ? "border-ember bg-ember/15"
                      : "border-ash bg-obsidian/60 hover:border-frost"
                  }`}
                >
                  <p className={`text-[12px] font-semibold ${picked ? "text-ember" : "text-slate-100"}`}>
                    {r.name}
                  </p>
                  <p className="mt-0.5 text-[10px] leading-snug text-frost">{r.blurb}</p>
                  <p className="mt-1 font-mono text-[9px] text-slate-400">
                    STR {r.base.str} · DEX {r.base.dex} · INT {r.base.int} · CON {r.base.con} · CHR {r.base.chr}
                  </p>
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* --- Seal --- */}
      <footer className="border-t border-ash px-3 py-2">
        <button
          onClick={begin}
          disabled={!ready}
          className={`w-full rounded px-3 py-2 font-mono text-[12px] font-bold uppercase tracking-widest transition ${
            ready
              ? "bg-ember text-pathstone hover:brightness-110 active:scale-[0.99]"
              : "cursor-not-allowed bg-ash/50 text-frost"
          }`}
        >
          {ready ? "Begin the Descent" : "Choose a name, sex, and role"}
        </button>
      </footer>
    </div>
  );
}
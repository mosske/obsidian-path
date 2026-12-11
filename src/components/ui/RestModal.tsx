"use client";

/**
 * Rest / Wait modal — the classic-RPG "Sleep & Wait Until [Time]" screen.
 *
 * Opened by tapping the HUD clock. Shows the live world clock (Day X • HH:MM
 * + phase), a set of quick presets (Wait 1 Hour, Wait Until Dawn, Wait Until
 * 3:00 PM, Sleep Until Morning), and a free "wait until any hour" picker that
 * reaches up to a full day ahead (next-day times included). Every option
 * previews its real wait duration and estimated vitality recovered — night
 * sleep heals faster than a daytime wait (the engine's restSystem owns the
 * rules; this component only proposes durations).
 *
 * While hostile enemies are alive the whole modal locks with the classic
 * "Cannot rest with enemies nearby" notice. Confirming dispatches the
 * decoupled `obsidian-rest` CustomEvent — the engine scene runs the combat
 * check, ambush roll, heal, and clock fast-forward, exactly like the
 * inventory-toggle pattern keeps engine and React separate.
 */
import { useMemo, useState } from "react";
import { Moon, Sun, Sunrise, Sunset, X } from "lucide-react";
import {
  hoursUntil,
  formatWait,
  nightFractionOfWindow,
  restHealFor,
  CANNOT_REST_MESSAGE,
} from "@/engine/systems/restSystem";

/** One selectable rest option (a preset or a picked hour). */
interface RestOption {
  label: string;
  /** Real hours to advance when chosen. */
  hours: number;
  /** Icon accent for the option row. */
  icon: "sun" | "moon" | "dawn" | "dusk";
}

/** Capitalize the phase for display ("night" -> "Night"). */
function phaseLabel(phase: string): string {
  return phase.charAt(0).toUpperCase() + phase.slice(1);
}

/** 0-based hour (float) -> "HH:MM". */
function clockText(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const hh = Math.floor(h);
  const mm = Math.floor((h - hh) * 60);
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

export function RestModal({
  className,
  day,
  hour,
  phase,
  threats,
  onClose,
}: {
  className?: string;
  /** In-game day count (1-based). */
  day: number;
  /** Current hour as a float (0 ≤ hour < 24). */
  hour: number;
  /** Current day phase. */
  phase: string;
  /** Live enemies — anything above zero locks resting. */
  threats: number;
  onClose: () => void;
}) {
  // Free-form "wait until this hour" picker (0..23).
  const [targetHour, setTargetHour] = useState(6);
  const locked = threats > 0;

  /** Whether a wait of `hours` from now crosses midnight (=> "tomorrow"). */
  const crossesMidnight = useMemo(() => {
    return (h: number) => {
      if (h >= 24) return true;
      const end = (hour + h) % 24;
      return end < hour % 24 || h >= 24;
    };
  }, [hour]);

  /** Estimated vitality recovered for a candidate wait (mirrors engine rules). */
  const healEstimate = (h: number): number =>
    Math.round(restHealFor(h, nightFractionOfWindow(hour, h)) * 10) / 10;

  /** The quick presets, each resolved against the live clock. */
  const presets: RestOption[] = useMemo(() => {
    const opts: RestOption[] = [
      { label: "Wait 1 Hour", hours: 1, icon: "sun" },
      { label: "Wait Until Dawn (6:00)", hours: hoursUntil(6, hour), icon: "dawn" },
      { label: "Wait Until 3:00 PM (15:00)", hours: hoursUntil(15, hour), icon: "sun" },
      { label: "Sleep Until Morning (6:00)", hours: hoursUntil(6, hour), icon: "moon" },
    ];
    return opts;
  }, [hour]);

  /** Free picker: wait until the selected hour's next occurrence. */
  const custom: RestOption = useMemo(
    () => ({
      label: `Wait Until ${String(targetHour).padStart(2, "0")}:00`,
      hours: hoursUntil(targetHour, hour),
      icon: targetHour >= 18 || targetHour < 6 ? "moon" : targetHour < 8 ? "dawn" : "sun",
    }),
    [targetHour, hour],
  );

  function choose(hours: number): void {
    if (locked || !(hours > 0)) return;
    // The engine scene owns the rules (combat re-check, ambush roll, heal,
    // clock fast-forward) and reports back via obsidian-rest-result.
    window.dispatchEvent(new CustomEvent("obsidian-rest", { detail: { hours } }));
    onClose();
  }

  const OptionIcon = ({ icon }: { icon: RestOption["icon"] }) => {
    const cls = "w-4 h-4 shrink-0";
    if (icon === "moon") return <Moon className={`${cls} text-sky-300`} />;
    if (icon === "dawn") return <Sunrise className={`${cls} text-amber-300`} />;
    if (icon === "dusk") return <Sunset className={`${cls} text-orange-300`} />;
    return <Sun className={`${cls} text-amber-200`} />;
  };

  const OptionRow = ({ opt }: { opt: RestOption }) => {
    const wait = crossesMidnight(opt.hours) ? `${formatWait(opt.hours)} · tomorrow` : formatWait(opt.hours);
    const heal = healEstimate(opt.hours);
    return (
      <button
        onClick={() => choose(opt.hours)}
        disabled={locked}
        className="flex w-full items-center gap-2 rounded-md border border-slate-700 bg-slate-800/70 px-3 py-2 text-left transition hover:border-slate-500 hover:bg-slate-700/70 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-40"
      >
        <OptionIcon icon={opt.icon} />
        <span className="flex-1 text-sm text-slate-100">{opt.label}</span>
        <span className="text-right">
          <span className="block font-mono text-xs text-slate-300">{wait}</span>
          <span className="block font-mono text-[10px] text-emerald-400">
            {heal > 0 ? `+${heal} vitality` : "no recovery"}
          </span>
        </span>
      </button>
    );
  };

  return (
    <div
      className={`bg-slate-900/95 border border-slate-700 rounded-lg shadow-xl backdrop-blur ${className ?? ""}`}
    >
      <header className="flex items-center justify-between px-3 py-2 border-b border-slate-700">
        <h2 className="text-sm font-semibold text-slate-100 tracking-wide flex items-center gap-2">
          {phase === "night" ? (
            <Moon className="w-4 h-4 text-sky-300" />
          ) : phase === "dawn" ? (
            <Sunrise className="w-4 h-4 text-amber-300" />
          ) : phase === "dusk" ? (
            <Sunset className="w-4 h-4 text-orange-300" />
          ) : (
            <Sun className="w-4 h-4 text-amber-200" />
          )}
          Rest &amp; Wait
        </h2>
        <button
          onClick={onClose}
          aria-label="Close rest menu"
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-300 transition hover:bg-slate-700/70"
        >
          <X className="w-4 h-4" />
        </button>
      </header>

      {/* Live world clock — what the player is resting *from*. */}
      <div className="px-3 pt-2 pb-1 font-mono text-xs text-slate-300">
        Day {day} · {clockText(hour)} ·{" "}
        <span className="text-slate-100">{phaseLabel(phase)}</span>
      </div>

      {locked && (
        <div className="mx-3 mb-2 rounded-md border border-red-500/40 bg-red-950/50 px-3 py-2 text-xs text-red-300">
          {CANNOT_REST_MESSAGE}
        </div>
      )}

      <div className="flex flex-col gap-1.5 px-3 pb-3">
        {presets.map((p) => (
          <OptionRow key={p.label} opt={p} />
        ))}

        {/* Free picker — any target hour, up to a full day ahead. */}
        <div className="mt-1 flex items-center gap-2">
          <label htmlFor="rest-target-hour" className="text-xs text-slate-400">
            Until
          </label>
          <select
            id="rest-target-hour"
            value={targetHour}
            disabled={locked}
            onChange={(e) => setTargetHour(Number(e.target.value))}
            className="flex-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1.5 font-mono text-xs text-slate-100 disabled:opacity-40"
          >
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                {String(h).padStart(2, "0")}:00
              </option>
            ))}
          </select>
        </div>
        <OptionRow opt={custom} />

        <p className="pt-1 text-center text-[10px] text-slate-500">
          Sleeping through the night heals faster than waiting by day.
        </p>
      </div>
    </div>
  );
}
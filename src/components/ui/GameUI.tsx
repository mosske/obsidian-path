"use client";

import { useEffect, useRef, useState } from "react";
import { Compass, Download, Flame, Heart, Moon, ScrollText, Skull, Snowflake, Sparkles, Sun, User } from "lucide-react";
import { initGame } from "@/engine";
import { getInstance } from "@/engine/gameState/gameManager";
import { CharacterStore } from "@/engine/gameState/character";
import { SAVE_SLOTS } from "@/engine/systems/saveManager";
import { HudPanel } from "@/components/ui/HudPanel";
import { InventoryPanel } from "@/components/ui/InventoryPanel";
import { CharacterSheet } from "@/components/ui/CharacterSheet";
import { CharacterCreation } from "@/components/ui/CharacterCreation";
import { RestModal } from "@/components/ui/RestModal";
import { ShopModal } from "@/components/ui/ShopModal";
import { QuestDialog } from "@/components/ui/QuestDialog";
import { TrainerDialog } from "@/components/ui/TrainerDialog";
import { QuestJournal } from "@/components/ui/QuestJournal";
import Minimap from "@/components/ui/Minimap";
import { getQuestSystem, QUEST_UPDATE_EVENT, type QuestView } from "@/engine/gameState/quests";
// Pure module (no Phaser/React): the engine-side modal input gate. Flipping it
// off while any overlay is open guarantees taps can never leak into the world,
// even if a DOM backdrop were ever missed.
import { setWorldInputEnabled } from "@/engine/gameState/uiInput";
// Type-only import: erased at compile time, so the (phaser-backed) SiteManager
// never enters the SSR graph through this statically-imported component.
import type { SiteInteractPayload } from "@/engine/world/SiteManager";

interface HudState {
  vitality: number;
  maxVitality: number;
  threats: number;
  floor: number;
  kills: number;
  /** In-game day count (1-based) — the classic RPG day counter. */
  day: number;
  /** Hour of day as a float (0 ≤ hour < 24) — drives the clock readout. */
  hour: number;
  /** Current day phase ("dawn" | "day" | "dusk" | "night"). */
  phase: string;
  /** Turn-loop phase for the HUD indicator ("player" | "enemies" | "dead"). */
  turn: string;
  /**
   * Active biome-harshness status ("Frostbite" | "Heatstroke" | null) — the
   * badge that makes Frost/Ember tick damage a visible damage source.
   */
  harshness: string | null;
}

const HUD_POLL_MS = 100; // ~10Hz is plenty for a bar readout

/** Hour float -> 24-hour "HH:MM" (the HUD clock readout). */
function clockText(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const hh = Math.floor(h);
  const mm = Math.floor((h - hh) * 60);
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

/** "night" -> "Night" for the phase label. */
function phaseLabel(phase: string): string {
  return phase.charAt(0).toUpperCase() + phase.slice(1);
}

export default function GamePage() {
  const containerRef = useRef<HTMLDivElement>(null);
  // Save-manager singleton (module-level, safe at render time): the slot
  // buttons below call saveRun/setActiveSlot/getActiveSlot directly from JSX.
  const game = getInstance();
  const [hud, setHud] = useState<HudState>({
    vitality: 3,
    maxVitality: 3,
    threats: 0,
    floor: 0,
    kills: 0,
    day: 1,
    hour: 9,
    phase: "day",
    turn: "player",
    harshness: null,
  });

  // Mount the Phaser game into the canvas container once the DOM is ready.
  useEffect(() => {
    if (!containerRef.current) return;
    initGame(containerRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Register the offline service worker (production only — dev hot-reload and
  // the SW's stale-while-revalidate cache fight each other). Runs client-side
  // after mount, so SSR pre-render never touches `navigator`.
  useEffect(() => {
    // Read NODE_ENV off globalThis so this file needs no @types/node (the
    // bundler still inlines/defines it in production builds).
    if ((globalThis as { process?: { env?: { NODE_ENV?: string } } }).process?.env?.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => {
      /* registration failure is non-fatal — the game runs fine online */
    });
  }, []);

  // Poll the engine for live HUD state and push it into React.
  useEffect(() => {
    const game = getInstance();
    if (!game) return;
    let frame = 0;
    const id = setInterval(() => {
      if (++frame % 10 === 0 && game.ready) setHud(game.snapshot());
    }, HUD_POLL_MS);
    return () => clearInterval(id);
  }, []);

  // Detect portrait vs landscape so the two HUD columns swap when held sideways.
  const [landscape, setLandscape] = useState(false);
  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;
    const onResize = () => setLandscape(node.clientWidth > node.clientHeight);
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Inventory panel visibility — toggled by the HUD inventory button via a
  // CustomEvent dispatched from Phaser, so the engine stays decoupled from React.
  const [invOpen, setInvOpen] = useState(false);
  useEffect(() => {
    // Any toggle event flips the panel; the engine never needs React state, so it
    // only signals intent here and page.tsx owns the open/closed state.
    function onToggle(_e: Event) {
      setInvOpen((v) => !v);
    }
    window.addEventListener("obsidian-inventory-toggle", onToggle);
    return () => window.removeEventListener("obsidian-inventory-toggle", onToggle);
  }, []);

  // Character sheet visibility + the creation gate. The sheet toggles from the
  // HUD button or the C key; the creation overlay blocks everything until the
  // character is sealed (polled from the store so engine-side changes show up).
  const [charOpen, setCharOpen] = useState(false);
  const [needsCreation, setNeedsCreation] = useState(() => CharacterStore.getInstance().needsCreation);
  useEffect(() => {
    const store = CharacterStore.getInstance();
    const id = window.setInterval(() => setNeedsCreation(store.needsCreation), 500);
    return () => window.clearInterval(id);
  }, []);
  useEffect(() => {
    // C opens/closes the sheet; ignored while typing in a field (the creation
    // form's name input) or while creation is still pending.
    function onKey(e: KeyboardEvent) {
      if (e.key !== "c" && e.key !== "C") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (CharacterStore.getInstance().needsCreation) return;
      setCharOpen((v) => !v);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // --- Sleep & Wait (classic RPG rest system) ---------------------------------
  // Tapping the HUD clock opens the Rest/Wait modal. Confirming dispatches the
  // decoupled `obsidian-rest` event (the engine scene runs the combat check,
  // ambush roll, heal, and clock fast-forward); the outcome comes back as
  // `obsidian-rest-result`, which toasts here — same pattern as the inventory
  // toggle, so the engine never imports React.
  const [restOpen, setRestOpen] = useState(false);
  const [restToast, setRestToast] = useState<{ msg: string; ok: boolean } | null>(null);
  useEffect(() => {
    function onResult(e: Event) {
      const d = (e as CustomEvent).detail as
        | { ok: boolean; reason?: string; healed?: number; slept?: boolean }
        | undefined;
      if (!d) return;
      const msg = d.ok
        ? `${d.slept ? "Slept" : "Waited"}${d.healed && d.healed > 0 ? ` · +${d.healed} vitality` : ""}`
        : (d.reason ?? "Rest failed");
      setRestToast({ msg, ok: d.ok });
      window.setTimeout(() => setRestToast(null), 3500);
    }
    window.addEventListener("obsidian-rest-result", onResult);
    return () => window.removeEventListener("obsidian-rest-result", onResult);
  }, []);

  // --- NPC interactions + quest tracker (overhaul M3b) -----------------------
  // Tapping a town NPC dispatches the decoupled `obsidian-interact` event
  // (SiteManager) — this component routes it to the shop or quest dialog. The
  // quest tracker chip reads the single quest slot directly from the pure
  // QuestSystem store, refreshed by its update event (kills progress live).
  const [npc, setNpc] = useState<SiteInteractPayload | null>(null);
  // Quest Journal visibility (Part A, §2i A4): the HUD quest chip opens it.
  const [journalOpen, setJournalOpen] = useState(false);
  useEffect(() => {
    function onInteract(e: Event) {
      const d = (e as CustomEvent).detail as SiteInteractPayload | undefined;
      if (!d) return;
      setNpc(d);
    }
    window.addEventListener("obsidian-interact", onInteract);
    return () => window.removeEventListener("obsidian-interact", onInteract);
  }, []);

  // --- Modal input lock (M4, §2h) ---------------------------------------------
  // Whenever ANY overlay is on screen (rest, shop, quest dialog, journal,
  // inventory, character sheet, or the character-creation gate), world input
  // is disabled engine-side so taps/swipes can never act on the game
  // underneath. The DOM backdrops already catch pointer events; this is the
  // belt-and-braces gate the Phaser scene + TouchInput check before acting.
  const anyModalOpen = restOpen || npc !== null || invOpen || charOpen || journalOpen || needsCreation;
  useEffect(() => {
    setWorldInputEnabled(!anyModalOpen);
    // Re-arm on unmount so a torn-down game never leaves input locked.
    return () => setWorldInputEnabled(true);
  }, [anyModalOpen]);

  const [questView, setQuestView] = useState<QuestView | null>(() => getQuestSystem().view());
  const [questToast, setQuestToast] = useState<string | null>(null);
  useEffect(() => {
    let wasCompleted = getQuestSystem().view()?.completed ?? false;
    function refresh() {
      const v = getQuestSystem().view();
      setQuestView(v);
      // Toast the moment the quest flips to complete (reward already granted).
      if (v && v.completed && !wasCompleted) {
        setQuestToast(`Quest complete — ${v.title} · +${v.reward.xp} XP · +${v.reward.gold}g`);
        window.setTimeout(() => setQuestToast(null), 4000);
      }
      wasCompleted = v?.completed ?? false;
    }
    window.addEventListener(QUEST_UPDATE_EVENT, refresh);
    const id = window.setInterval(refresh, 1000);
    return () => {
      window.removeEventListener(QUEST_UPDATE_EVENT, refresh);
      window.clearInterval(id);
    };
  }, []);

  // World clock button ("Day X · HH:MM · Phase") — shared by both the
  // landscape and portrait top-row layouts. Tapping it opens the Rest & Wait
  // modal. Lives in the flex flow (pointer-events-auto inside the
  // pointer-events-none row) so it can never overlap the stat panels.
  const clockButton = (
    <button
      onClick={() => setRestOpen(true)}
      title="Rest & Wait"
      aria-label="Open rest and wait menu"
      className="pointer-events-auto inline-flex shrink-0 items-center gap-1.5 rounded-md border border-ash/60 bg-pathstone/85 px-2 py-1.5 font-mono text-[10px] text-slate-200 backdrop-blur transition hover:bg-pathstone active:scale-95 sm:px-2.5 sm:text-xs"
    >
      {hud.phase === "night" ? (
        <Moon className="h-3 w-3 shrink-0 text-sky-300" />
      ) : (
        <Sun className="h-3 w-3 shrink-0 text-amber-200" />
      )}
      <span className="whitespace-nowrap">
        Day {hud.day} · {clockText(hud.hour)}
      </span>
      <span className="hidden whitespace-nowrap text-frost sm:inline">· {phaseLabel(hud.phase)}</span>
    </button>
  );

  return (
    <div className="relative h-dvh w-dvw overflow-hidden bg-obsidian-deep">
      {/* Dedicated Phaser viewport: fills the viewport exactly in every
          orientation (RESIZE scale mode) and never scrolls or zooms over the
          game on touch — so taps always land on HUD buttons, not the page. */}
      <div ref={containerRef} className="phaser-container absolute inset-0 touch-none select-none" />

      {/* World clock readout lives INSIDE the top HUD row below (in-flow, so it
          can never overlap the stat panels at any orientation). Tapping it
          opens the classic RPG Rest & Wait modal. */}

      {/* Turn indicator (overhaul M1): the classic RPG "whose move is it" chip.
          YOUR TURN (green) while the player may act, ENEMY TURN (ember) while
          the pack resolves its actions — the transient "resolving" phase is
          filtered engine-side so this never flickers mid-beat. Hidden once
          dead (the death overlay takes over). Anchored TOP-RIGHT (M3b) so it
          never collides with the quest tracker chip pinned top-left. */}
      {(hud.turn === "player" || hud.turn === "enemies") && (
        <div
          className={`pointer-events-none absolute right-2 top-16 z-20 rounded-md border px-2.5 py-1 font-mono text-[10px] uppercase tracking-widest backdrop-blur sm:right-4 sm:top-20 sm:text-xs ${
            hud.turn === "player"
              ? "border-emerald-500/40 bg-emerald-950/60 text-emerald-300"
              : "border-ember/50 bg-red-950/60 text-ember"
          }`}
        >
          {hud.turn === "player" ? "Your Turn" : "Enemy Turn"}
        </div>
      )}

      {/* Quest tracker chip (overhaul M3b; Part A §2i A4): the active quest +
          live progress, pinned top-left below the vitality panel — the classic
          RPG quest-log position. Tapping it opens the Quest Journal (Current /
          Completed tabs, Set Active / Drop). Hidden once the quest completes
          (the completion toast takes over for a moment). Truncates rather than
          wrapping, so it can never push the clock or stats out of the top row. */}
      {questView && !questView.completed && (
        <div className="absolute left-2 top-16 z-20 max-w-[46%] sm:left-4 sm:top-20">
          <button
            onClick={() => setJournalOpen(true)}
            title="Open quest journal"
            aria-label="Open quest journal"
            className="pointer-events-auto flex max-w-full items-center gap-1.5 rounded-md border border-amber-400/30 bg-pathstone/85 px-2 py-1 text-left backdrop-blur transition hover:border-amber-400/60 active:scale-95"
          >
            <ScrollText className="h-3 w-3 shrink-0 text-amber-300" />
            <span className="truncate font-mono text-[10px] text-amber-100 sm:text-[11px]">
              {questView.title} · {questView.progress}/{questView.count}
            </span>
          </button>
        </div>
      )}

      {/* Minimap (M6, §2h): downsampled tile patch under the turn chip —
          rivers grade by depth, fords brighten, passes read as trails, and
          the quest target (gold) / town anchor (cyan) guides the way with
          rim-clamped arrows. Pure display: taps pass straight through. */}
      <Minimap />

      {/* Quest completion toast — fires the moment the last objective falls
          (the reward is already granted engine-side by then). Sits just below
          the rest toast slot so the two never overlap. */}
      {questToast && (
        <div className="pointer-events-none absolute left-1/2 top-[10.5rem] z-30 -translate-x-1/2 rounded-md border border-amber-400/40 bg-amber-950/70 px-3 py-1.5 font-mono text-xs text-amber-200 backdrop-blur">
          {questToast}
        </div>
      )}

      {/* Rest outcome toast — heals, waits, and ambush/combat-check failures
          reported back by the engine via obsidian-rest-result. Sits below the
          turn chip so it never covers the stat panels either. */}
      {restToast && (
        <div
          className={`pointer-events-none absolute left-1/2 top-28 z-30 -translate-x-1/2 rounded-md border px-3 py-1.5 font-mono text-xs backdrop-blur sm:top-32 ${
            restToast.ok
              ? "border-emerald-500/40 bg-emerald-950/70 text-emerald-200"
              : "border-red-500/40 bg-red-950/70 text-red-200"
          }`}
        >
          {restToast.msg}
        </div>
      )}

      {/* Save + slot switcher (kept outside the pointer-events-none HUD wrapper so
          it stays interactive). Anchored bottom-left so it never overlaps either HUD
          column in landscape, and raised above the death-beat overlay so save/slot
          actions still work on the "YOU DIED" screen. */}
      <div className="absolute bottom-2 left-2 z-30 flex p-1 sm:p-3">
        <HudPanel className="pointer-events-auto w-full max-w-[14rem]">
          <div className="flex items-center gap-2">
            <button
              // Toggle flows through a decoupled event so the engine can drive the
              // panel from Phaser without importing React state (keeps them separate).
              onClick={() => window.dispatchEvent(new CustomEvent("obsidian-inventory-toggle"))}
              title="Inventory"
              aria-label="Open inventory"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-100 transition hover:bg-pathstone/70 active:scale-95"
            >
              <Sparkles size={16} />
            </button>

            <button
              onClick={() => setCharOpen((v) => !v)}
              title="Character sheet (C)"
              aria-label="Open character sheet"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-100 transition hover:bg-pathstone/70 active:scale-95"
            >
              <User size={16} />
            </button>

            <button
              onClick={() => game.saveRun(game.getActiveSlot())}
              title="Save current run"
              aria-label="Save run"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-ash transition hover:bg-pathstone/70 active:scale-95"
            >
              <Download size={16} />
            </button>

            <div className="flex items-center gap-1.5">
              {SAVE_SLOTS.map((slot) => {
                const rec = (getInstance().loadRuns() as Record<string, any>)[slot];
                return (
                  <button
                    key={slot}
                    onClick={() => game.setActiveSlot(slot)}
                    title={rec ? `Slot ${slot} — deepest floor ${rec.deepestFloor}` : `Slot ${slot}`}
                    aria-label={`Switch to save slot ${slot}`}
                    className={[
                      "inline-flex h-8 min-w-[2.5rem] items-center justify-center rounded-md px-1 text-xs font-semibold transition active:scale-95",
                      game.getActiveSlot() === slot
                        ? "bg-ember/80 text-pathstone shadow"
                        : rec
                          ? "border border-ash/40 bg-pathstone/60 text-ash hover:bg-pathstone/70"
                          : "border border-dimmed/50 bg-dimmed/30 text-dimmed/70",
                    ].join(" ")}
                  >
                    {slot}
                    <span className="ml-1 text-[10px] opacity-70">{rec?.deepestFloor ?? "-"}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </HudPanel>
      </div>

      {/* Live dark-theme HUD overlay, fed by the engine each frame. ONE flex
          row — stats left, world clock center, threats/floor right — so the
          three elements sit side by side and can never overlap at any
          orientation. Panels are min-w-0/flex-1 so they shrink (wrapping their
          text) instead of shoving the clock off-screen on narrow phones. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-1.5 p-2 text-slate-200 sm:gap-3 sm:p-4">
        {landscape ? (
          <>
            {/* Landscape: stats move LEFT, identity moves RIGHT so the title
                reads away from your thumb when held sideways. */}
            <HudPanel className="min-w-0 flex-1 overflow-hidden">
              <Stat icon={<Heart className="h-3 w-3 sm:h-4 sm:w-4 md:h-5 md:w-5 text-ember" />} label="Vitality" value={hud.vitality} max={hud.maxVitality} />
              {hud.harshness && (
                <div
                  className="mt-1 flex min-w-0 items-center gap-1.5 truncate font-mono uppercase tracking-widest text-[10px] sm:text-xs"
                  style={{ color: hud.harshness === "Frostbite" ? "#9fd8ff" : "#e0785a" }}
                >
                  {hud.harshness === "Frostbite" ? (
                    <Snowflake className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" />
                  ) : (
                    <Flame className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" />
                  )}
                  <span className="truncate">{hud.harshness}</span>
                </div>
              )}
              <div className="mt-1 flex min-w-0 items-center gap-1.5 truncate font-mono uppercase tracking-widest text-frost sm:text-xs md:tracking-widest">
                <Compass className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" />
                <span className="truncate">The Obsidian Path</span>
              </div>
            </HudPanel>

            {clockButton}

            <HudPanel className="min-w-0 flex-1 overflow-hidden">
              <Stat icon={<Skull className="h-3 w-3 sm:h-4 sm:w-4 md:h-5 md:w-5 text-slate-400" />} label="Threats" value={hud.threats} max={6} />
              <div className="mt-1 flex min-w-0 items-center gap-1.5 truncate font-mono uppercase tracking-widest text-frost sm:text-xs md:tracking-widest">
                <Sparkles className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" />
                <span className="truncate">Descending… Floor {hud.floor} · Kills {hud.kills}</span>
              </div>
            </HudPanel>
          </>
        ) : (
          <>
            {/* Left column in portrait: identity + stats. */}
            <HudPanel className="min-w-0 flex-1 overflow-hidden">
              <Stat icon={<Heart className="h-3 w-3 sm:h-4 sm:w-4 text-ember" />} label="Vitality" value={hud.vitality} max={hud.maxVitality} />
              {hud.harshness && (
                <div
                  className="mt-1 flex min-w-0 items-center gap-1.5 truncate font-mono uppercase tracking-wider sm:tracking-widest text-[10px] sm:text-xs"
                  style={{ color: hud.harshness === "Frostbite" ? "#9fd8ff" : "#e0785a" }}
                >
                  {hud.harshness === "Frostbite" ? (
                    <Snowflake className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" />
                  ) : (
                    <Flame className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" />
                  )}
                  <span className="truncate">{hud.harshness}</span>
                </div>
              )}
              <div className="mt-1 flex min-w-0 items-center gap-1.5 truncate text-[10px] sm:text-xs font-mono uppercase tracking-wider sm:tracking-widest text-frost">
                <Compass className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" />
                <span className="truncate">The Obsidian Path</span>
              </div>
            </HudPanel>

            {clockButton}

            <HudPanel className="min-w-0 flex-1 overflow-hidden">
              <Stat icon={<Skull className="h-3 w-3 sm:h-4 sm:w-4 text-slate-400" />} label="Threats" value={hud.threats} max={6} />
              <div className="mt-1 flex min-w-0 items-center gap-1.5 truncate text-[10px] sm:text-xs font-mono uppercase tracking-wider sm:tracking-widest text-frost">
                <Sparkles className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" />
                <span className="truncate">Descending… Floor {hud.floor} · Kills {hud.kills}</span>
              </div>
            </HudPanel>
          </>
        )}
      </div>

      {/* (The old mobile "joystick + buttons" hint bar lived here. It was
          removed: real on-screen touch controls are now drawn by the engine
          (TouchInput), and the bar overlapped the save/slot panel.) */}

      {/* Rest & Wait modal — opened by tapping the HUD clock. Centered sheet,
          dim backdrop closes it; the live hud state feeds its clock preview
          and the enemies-nearby lock. */}
      {restOpen && (
        <div className="pointer-events-auto absolute inset-0 z-31 flex items-center justify-center p-2 sm:p-4">
          <div className="absolute inset-0 bg-slate-950/70 backdrop-blur-sm" onClick={() => setRestOpen(false)} />
          <RestModal
            className="relative w-[min(94vw,22rem)]"
            day={hud.day}
            hour={hud.hour}
            phase={hud.phase}
            threats={hud.threats}
            onClose={() => setRestOpen(false)}
          />
        </div>
      )}

      {/* NPC dialogs (overhaul M3b): tapping the town vendor opens the shop,
          the elder opens the quest dialog, and the tutorial trainer opens the
          combat brief. Routed from the decoupled `obsidian-interact` event;
          the dim backdrop closes on outside tap. */}
      {npc?.kind === "vendor" && (
        <div className="pointer-events-auto absolute inset-0 z-32 flex items-center justify-center p-2 sm:p-4">
          <div className="absolute inset-0 bg-slate-950/70 backdrop-blur-sm" onClick={() => setNpc(null)} />
          <ShopModal
            className="relative w-[min(94vw,24rem)]"
            vendorName={npc.name}
            onClose={() => setNpc(null)}
          />
        </div>
      )}
      {npc?.kind === "questGiver" && (
        <div className="pointer-events-auto absolute inset-0 z-32 flex items-center justify-center p-2 sm:p-4">
          <div className="absolute inset-0 bg-slate-950/70 backdrop-blur-sm" onClick={() => setNpc(null)} />
          <QuestDialog
            className="relative w-[min(94vw,24rem)]"
            giverName={npc.name}
            questId={npc.id.startsWith("quest:") ? npc.id.slice("quest:".length) : npc.id}
            onClose={() => setNpc(null)}
          />
        </div>
      )}
      {npc?.kind === "trainer" && (
        <div className="pointer-events-auto absolute inset-0 z-32 flex items-center justify-center p-2 sm:p-4">
          <div className="absolute inset-0 bg-slate-950/70 backdrop-blur-sm" onClick={() => setNpc(null)} />
          <TrainerDialog
            className="relative w-[min(94vw,24rem)]"
            trainerName={npc.name}
            onClose={() => setNpc(null)}
          />
        </div>
      )}

      {/* Quest Journal (Part A, §2i A4): opened by tapping the HUD quest chip.
           Current / Completed tabs, Set Active / Drop per quest. Same decoupled
           backdrop pattern as the other modals. */}
      {journalOpen && (
        <div className="pointer-events-auto absolute inset-0 z-32 flex items-center justify-center p-2 sm:p-4">
          <div className="absolute inset-0 bg-slate-950/70 backdrop-blur-sm" onClick={() => setJournalOpen(false)} />
          <QuestJournal className="relative w-[min(94vw,24rem)]" onClose={() => setJournalOpen(false)} />
        </div>
      )}

      {/* Inventory panel (React, toggled by the HUD button). Rendered bottom-right
          and raised above the Phaser viewport + death overlay; a dim backdrop closes
          it on outside tap. */}
      {invOpen && (
        <div className="pointer-events-auto absolute inset-0 z-31 flex items-end justify-end p-2 sm:p-4">
          <div className="absolute inset-0 bg-slate-950/70 backdrop-blur-sm" onClick={() => setInvOpen(false)} />
          <InventoryPanel className="relative w-[min(92vw,18rem)] max-w-[18rem]" />
        </div>
      )}

      {/* Character sheet (paper doll) — same decoupled pattern as inventory:
          React owns the open state, the engine never sees it. */}
      {charOpen && !needsCreation && (
        <div className="pointer-events-auto absolute inset-0 z-31 flex items-center justify-end p-2 sm:p-4">
          <div className="absolute inset-0 bg-slate-950/70 backdrop-blur-sm" onClick={() => setCharOpen(false)} />
          <CharacterSheet
            className="relative max-h-[92dvh] w-[min(94vw,26rem)]"
            onClose={() => setCharOpen(false)}
          />
        </div>
      )}

      {/* Creation overlay — blocks the game until the character is sealed.
          Runs exactly once; the store flips needsCreation when it completes. */}
      {needsCreation && (
        <div className="ui-scroll pointer-events-auto absolute inset-0 z-40 flex items-center justify-center overflow-y-auto bg-obsidian/80 p-2 backdrop-blur-sm sm:p-4">
          <CharacterCreation className="max-h-[94dvh] w-[min(94vw,30rem)]" />
        </div>
      )}

      {/* Death beat overlay (rendered by Phaser, sits above the HUD). */}
      <div className="pointer-events-none absolute inset-0 z-20" />
    </div>
  );
}


function Stat({
  icon,
  label,
  value,
  max,
}: {
  icon: React.ReactNode;
  label: string;
  value: number;
  max: number;
}) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div className="flex min-w-0 items-center gap-2">
      {icon}
      {/* Label drops out on the narrowest phones (<400px) so the bar and the
          in-flow clock button always fit the top row without clipping. */}
      <span className="hidden min-[400px]:inline text-[10px] sm:text-[11px] font-mono uppercase tracking-widest text-frost">{label}</span>
      <div className="h-1.5 w-10 shrink-0 overflow-hidden rounded-full bg-obsidian sm:w-20 md:w-24 lg:w-28 xl:w-32">
        <div
          className="h-full rounded-full bg-gradient-to-r from-ember to-rose-400"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

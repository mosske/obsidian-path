/**
 * Rest & Wait rules (classic-RPG Sleep & Wait system) — pure logic, no Phaser.
 *
 * The scene owns the *effects* of resting (advancing the sky clock, healing
 * the player, spawning ambushers); this module owns the *rules* so they are
 * testable in isolation and shared by the engine's rest handler and any
 * future campfire/inn interactions:
 *
 * - **Combat check** — you cannot rest with hostile enemies alive.
 * - **Heal rates** — daytime waiting trickles vitality back slowly; sleeping
 *   through the night hours heals markedly faster. The rate for any rest
 *   window blends the two by the fraction of its hours that fall at night
 *   (18:00–06:00), so "Wait 1 Hour" at noon is a slow trickle while "Sleep
 *   Until Morning" from dusk is a full recovery.
 * - **Ambush interrupt** — resting inside a Veil-corrupted biome carries a
 *   chance of being ambushed mid-rest (the roll lives in the scene so it can
 *   spawn the ambushers and cancel the heal).
 */

/** Vitality restored per hour while *waiting* during daylight hours. */
export const DAY_WAIT_HEAL_PER_HOUR = 0.15;

/** Vitality restored per hour while *sleeping* through night hours. */
export const NIGHT_SLEEP_HEAL_PER_HOUR = 0.5;

/**
 * Per-biome ambush chance when resting (Veil-corrupted zones only). Natural
 * biomes — and the open world before they exist — map to no entry = 0.
 */
export const REST_AMBUSH_CHANCE: Record<string, number> = {
  obsidian: 0.3,
  ember: 0.2,
  frost: 0.2,
};

/** The classic rest gate: no hostile enemies may be alive. */
export function canRest(aliveEnemies: number): boolean {
  return aliveEnemies === 0;
}

/** The user-facing message when the combat check fails. */
export const CANNOT_REST_MESSAGE = "Cannot rest with enemies nearby";

/**
 * Fraction (0..1) of a rest window `[startHour, startHour + hours)` that
 * falls during night hours (18:00–06:00). Sampled in quarter-hour steps so
 * windows that wrap midnight compute exactly. Drives the day/night heal blend.
 */
export function nightFractionOfWindow(startHour: number, hours: number): number {
  if (!(hours > 0)) return 0;
  const steps = Math.max(1, Math.round(hours * 4));
  let nightSteps = 0;
  for (let i = 0; i < steps; i++) {
    const h = (startHour + ((i + 0.5) * hours) / steps) % 24;
    if (h >= 18 || h < 6) nightSteps++;
  }
  return nightSteps / steps;
}

/**
 * Vitality restored by a rest of `hours` given the night fraction of its
 * window: a linear blend between the day-wait trickle and the night-sleep
 * rate. Sleep-heavy windows (overnight rests) recover far faster than an
 * equivalent-length daytime wait.
 */
export function restHealFor(hours: number, nightFraction: number): number {
  const f = Math.max(0, Math.min(1, nightFraction));
  const rate =
    DAY_WAIT_HEAL_PER_HOUR +
    (NIGHT_SLEEP_HEAL_PER_HOUR - DAY_WAIT_HEAL_PER_HOUR) * f;
  return rate * Math.max(0, hours);
}

/**
 * Ambush chance for resting in a biome. Veil-corrupted zones (obsidian/ember/
 * frost) bite back; everything else is safe ground. Unknown/null biomes = 0.
 */
export function restAmbushChance(biomeKey: string | null | undefined): number {
  if (!biomeKey) return 0;
  return REST_AMBUSH_CHANCE[biomeKey] ?? 0;
}

/**
 * Real hours to wait until the next occurrence of `targetHour` (0..23),
 * starting at `currentHour` (float). Always lands within (0, 24]: a target
 * equal to the current hour means waiting a full day. When the wait crosses
 * midnight the result is implicitly "tomorrow" — the UI labels it as such.
 */
export function hoursUntil(targetHour: number, currentHour: number): number {
  const delta = (((targetHour - currentHour) % 24) + 24) % 24;
  return delta === 0 ? 24 : delta;
}

/** "3h 20m" / "45m" — compact duration label for the Rest modal buttons. */
export function formatWait(hours: number): string {
  const totalMin = Math.round(hours * 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}
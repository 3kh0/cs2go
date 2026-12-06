import type { Team } from "@cs2go/protocol";
import stats from "./data/weapon-stats.json" with { type: "json" };
import data from "./data/bot-profiles.json" with { type: "json" };
import { rulesFor, type MatchMode } from "./economy";

export type BotProfile = {
  name: string;
  skill: number;
  reactionTime: number;
  attackDelay: number;
  aimFocusDecay: number;
  aimFocusOffsetScale: number;
  aimFocusInterval: number;
  difficulty: string[];
  weaponPreference: string[];
  team?: string;
};
const profiles = data.profiles as BotProfile[];

export function botDifficulty(mode: MatchMode) {
  return data.difficulties[rulesFor(mode).botDifficulty] ?? "normal";
}

/** An unused profile of the difficulty, as BotProfileManager::GetRandomProfile picks; reused once all are taken. */
export function pickBotProfile(
  difficulty: string,
  team: Team,
  taken: Set<string>,
  random: () => number,
) {
  const matching = profiles.filter(
    (profile) =>
      profile.difficulty.includes(difficulty) && (!profile.team || profile.team === team),
  );
  const free = matching.filter((profile) => !taken.has(profile.name));
  const pool = free.length ? free : matching;
  return pool[Math.floor(random() * pool.length)];
}

export function preferredWeapons(profile: BotProfile) {
  return profile.weaponPreference.flatMap((slug) => {
    const weapon = stats.weapons.find((entry) => entry.slug === slug);
    return weapon ? [weapon.id] : [];
  });
}

export type AimFocus = { focus: number; interval: number; next: number; error: [number, number] };
export const createAimFocus = (): AimFocus => ({ focus: 0, interval: 0, next: 0, error: [0, 0] });

/** CCSBot::PickNewAimSpot; offset and error are in degrees, error is [yaw, pitch]. */
export function updateAimFocus(
  state: AimFocus,
  profile: BotProfile,
  offset: number,
  now: number,
  random: () => number,
) {
  if (now < state.next) return state.error;
  state.focus *= profile.aimFocusDecay ** state.interval;
  state.focus = Math.max(state.focus, Math.min(60, offset) * profile.aimFocusOffsetScale);
  const theta = random() * Math.PI * 2,
    radius = random() * state.focus;
  state.error = [radius * Math.cos(theta), radius * Math.sin(theta)];
  state.interval = profile.aimFocusInterval * (0.8 + random() * 0.4);
  state.next = now + state.interval;
  return state.error;
}

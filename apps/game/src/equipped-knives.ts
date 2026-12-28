import { isKnife } from "./physics";
import { defaultKnife } from "./loadouts";
import { saveEntry } from "./shared-storage";
import type { AgentTeam } from "./soldier";

const key = "cs2go-equipped-knives";
export function savedKnives() {
  const knives = { ct: defaultKnife("ct"), t: defaultKnife("t") };
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "{}");
    for (const team of ["ct", "t"] as const)
      if (Number.isInteger(saved?.[team]) && isKnife(saved[team])) knives[team] = saved[team];
  } catch {
    // Keep team defaults when storage is unavailable.
  }
  return knives;
}
export const equippedKnives = savedKnives();
const picks = { ct: 0, t: 0 };
export function equipKnife(team: AgentTeam, id: number, notify = false) {
  if (!isKnife(id)) return;
  picks[team]++;
  equippedKnives[team] = id;
  if (notify) window.dispatchEvent(new Event("cs2go-knives-change"));
  saveEntry(key, savedKnives, team, id);
}
export async function equipKnifeWhen(team: AgentTeam, id: number, ready: Promise<unknown>) {
  const pick = ++picks[team];
  await ready;
  if (pick !== picks[team]) return false;
  equipKnife(team, id, true);
  return true;
}

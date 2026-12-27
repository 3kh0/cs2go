import stats from "./data/weapon-stats.json" with { type: "json" };
import tagging from "./data/tagging.json" with { type: "json" };
import convarData from "./data/convars.json" with { type: "json" };
import { SOURCE_UNIT, ZEUS } from "./physics";

export type Flinch = { large: number; small: number };
const flinch = tagging.weapons as Record<string, Flinch>;
const KNIFE_SPEED = 250;
export type Taggable = { flinchStack?: number; velocityModifier?: number; stamina?: number };
export function weaponFlinch(weapon: number | "hegrenade"): Flinch {
  if (weapon === ZEUS) return flinch.taser;
  return flinch[weapon === "hegrenade" ? weapon : (stats.weapons[weapon]?.slug ?? "knife")];
}
// cs:go sdk CCSPlayer::OnTakeDamage: the victim's held speed scales and caps the slowdown,
// repeated hits stack toward the attacker's small modifier, and friendly fire lerps it away
export function applyTagging(
  victim: Taggable,
  source: Flinch,
  victimMaxSpeed: number,
  friendlyRatio = 1,
  grenadeHealthDamage?: number,
) {
  let large = source.large;
  if (grenadeHealthDamage !== undefined)
    large = Math.min(1.5, large + (1 - grenadeHealthDamage / 40) * 1.05);
  const stack = victim.flinchStack ?? 1;
  victim.flinchStack = Math.min(stack, Math.min(large, large - (1 - stack) * source.small));
  const speed = victimMaxSpeed / SOURCE_UNIT;
  let modifier = victim.flinchStack * convarData.convars.mp_tagging_scale;
  modifier *= Math.max(0.15, (speed - 120) / (KNIFE_SPEED - 120)) * 0.8 + 0.08;
  const ratio = Math.min(1, (speed - 80) / (KNIFE_SPEED - 80)) * 1.2 - 0.08;
  modifier = Math.min(Math.max(modifier, Math.max(0.2, ratio / 4)), large > 0.65 ? large : 0.65);
  victim.stamina = Math.min(
    convarData.convars.sv_staminamax,
    Math.max(0, (victim.stamina ?? 0) + 8 * (1 - modifier)),
  );
  victim.velocityModifier = Math.min(
    victim.velocityModifier ?? 1,
    1 + (modifier - 1) * friendlyRatio,
  );
}
// the stack decays 0.35 per second; the speed modifier recovers 0.4 per second on the ground
export function recoverTagging(victim: Taggable, dt: number, grounded: boolean) {
  if (victim.flinchStack !== undefined)
    victim.flinchStack = Math.min(1, Math.max(0.1, victim.flinchStack + dt * 0.35));
  if (grounded && victim.velocityModifier !== undefined && victim.velocityModifier < 1)
    victim.velocityModifier = Math.min(1, victim.velocityModifier + dt / 2.5);
}
export const taggedSpeed = (victim: Taggable, grounded: boolean) =>
  grounded ? (victim.velocityModifier ?? 1) : 1;

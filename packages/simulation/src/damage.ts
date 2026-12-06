import { rulesFor } from "./economy";
export type HitRegion = "head" | "chest" | "stomach" | "arm" | "leg";

export function hitRegion(head: boolean, height: number, crouch = false): HitRegion {
  const standingHeight = crouch ? height * (1.65 / 1.1) : height;
  return head
    ? "head"
    : standingHeight < 0.85
      ? "leg"
      : standingHeight < 1.08
        ? "stomach"
        : "chest";
}

// native hitgroups: 1 head, 2 chest, 3 stomach, 4/5 arms, 6/7 legs, 8 neck
export function hitgroupRegion(group: number): HitRegion {
  return group === 1
    ? "head"
    : group === 3
      ? "stomach"
      : group === 4 || group === 5
        ? "arm"
        : group === 6 || group === 7
          ? "leg"
          : "chest";
}

export function hitRegionMultiplier(region: HitRegion, headMultiplier = 4) {
  return region === "head"
    ? headMultiplier
    : region === "stomach"
      ? 1.25
      : region === "leg"
        ? 0.75
        : 1;
}

/** damage already includes range, penetration and hit-region scaling.
 * Standard armor: weapon armor ratio / 2 reaches health; half of absorbed
 * damage spends armor. A depleted vest can absorb only twice its remaining AP.
 * Both human and bot hits must use this same calculation.
 */
export function applyArmorDamage(
  damage: number,
  region: HitRegion,
  armor: number,
  helmet: boolean,
  armorRatio: number,
) {
  const incoming = Math.max(0, damage);
  const availableArmor = Math.max(0, armor);
  const protectedHit = region !== "leg" && (region !== "head" || helmet);
  if (!protectedHit || availableArmor === 0)
    return { healthDamage: incoming, armorDamage: 0, armor: availableArmor };
  const ratio = Math.min(1, Math.max(0, armorRatio * 0.5));
  const armorDamage = Math.min(availableArmor, (incoming - incoming * ratio) * 0.5);
  return {
    healthDamage: incoming - armorDamage * 2,
    armorDamage,
    armor: availableArmor - armorDamage,
  };
}

export function friendlyFireScale(
  mode: "casual" | "competitive" | "deathmatch",
  kind: "bullet" | "other",
) {
  // Deathmatch has no teammates; callers only scale allied damage.
  if (mode === "deathmatch") return 1;
  const rules = rulesFor(mode);
  return kind === "bullet" ? rules.friendlyFireBullets : rules.friendlyFireOther;
}

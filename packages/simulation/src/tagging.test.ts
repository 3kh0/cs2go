import { expect, test } from "vitest";
import { applyTagging, recoverTagging, weaponFlinch, type Taggable } from "./tagging";
import { SOURCE_UNIT } from "./physics";

const rifle = 215 * SOURCE_UNIT;
test("a rifle hit slows a rifle carrier to about a quarter speed and repeated hits stack", () => {
  const victim: Taggable = {};
  applyTagging(victim, weaponFlinch(0), rifle);
  // large 0.4 scaled by (215 - 120) / 130 * 0.8 + 0.08
  expect(victim.velocityModifier).toBeCloseTo(0.4 * ((95 / 130) * 0.8 + 0.08), 5);
  expect(victim.stamina).toBeGreaterThan(5);
  const first = victim.velocityModifier!;
  applyTagging(victim, weaponFlinch(0), rifle);
  expect(victim.velocityModifier).toBeLessThan(first);
  expect(victim.velocityModifier).toBeGreaterThanOrEqual(0.2);
});

test("a knife carrier is tagged less and allied hits without friendly fire do not tag", () => {
  const knife: Taggable = {},
    rifleman: Taggable = {},
    ally: Taggable = {};
  applyTagging(knife, weaponFlinch(0), 250 * SOURCE_UNIT);
  applyTagging(rifleman, weaponFlinch(0), rifle);
  expect(knife.velocityModifier).toBeGreaterThan(rifleman.velocityModifier!);
  applyTagging(ally, weaponFlinch(0), rifle, 0);
  expect(ally.velocityModifier).toBe(1);
});

test("the slowdown recovers in 2.5 seconds on the ground and not in the air", () => {
  const victim: Taggable = {};
  applyTagging(victim, weaponFlinch(0), rifle);
  const tagged = victim.velocityModifier!;
  recoverTagging(victim, 1, false);
  expect(victim.velocityModifier).toBe(tagged);
  recoverTagging(victim, 2.5, true);
  expect(victim.velocityModifier).toBe(1);
  expect(victim.flinchStack).toBe(1);
});

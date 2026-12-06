import { isKnife, weapons } from "./physics";
import surfaceData from "./data/surface-properties.json" with { type: "json" };
// Current shipped CS2 weapons.vdata, pinned provenance in the imported snapshot.
export const SOURCE_UNITS_PER_METER = 1 / 0.0254;
export const ballistics = weapons.map(({ damage, power, range, modifier }, index) =>
  // Knife vdata inherits firearm defaults that do not describe melee tracing.
  isKnife(index)
    ? { damage: 35, power: 0, range: 0, modifier: 1 }
    : { damage, power, range, modifier },
);
/** A CS2 surface property name, matched without regard to case. */
export type BulletMaterial = string;
type SurfaceProperty = { material?: string; penetration?: number };
const surfaces = new Map<string, SurfaceProperty>(
  Object.entries(surfaceData.surfaces).map(([name, surface]) => [name.toLowerCase(), surface]),
);
const fallback = surfaces.get("default")!;
export function surfaceProperty(name: string | undefined) {
  return (name && surfaces.get(name.toLowerCase())) || fallback;
}
export function rangeDamage(damage: number, distanceMeters: number, modifier: number) {
  return damage * Math.pow(modifier, (distanceMeters * SOURCE_UNITS_PER_METER) / 500);
}
export function penetrate(
  damage: number,
  power: number,
  thicknessMeters: number,
  material: BulletMaterial,
) {
  // cs:go sdk HandleBulletPenetration; the exit surface is assumed to match the entry
  const surface = surfaceProperty(material);
  const grate = surface.material === "G" || surface.material === "Y";
  const modifier = grate
    ? 3
    : surface.material === "W" || surface.material === "U"
      ? 3
      : surface.material === "L"
        ? 2
        : (surface.penetration ?? fallback.penetration!);
  const thickness = thicknessMeters * SOURCE_UNITS_PER_METER;
  if (thickness > 90 || power <= 0 || modifier <= 0) return 0;
  const loss =
    damage * (grate ? 0.05 : 0.16) +
    (3 / power) * 1.25 * (3 / modifier) +
    (thickness * thickness) / (24 * modifier);
  return Math.max(0, damage - Math.max(0, loss));
}

import { weapons } from "./physics";
import { skinChoice, skinName, type SkinChoice } from "./skins";
import type { AgentTeam } from "./soldier";
let serial = 0;
export type WeaponInstance = Readonly<{
  serial: number;
  weapon: number;
  creator: string;
  skin: Readonly<SkinChoice>;
}>;
/** Appearance is captured on creation, never inferred from the current holder; `loadout` is the
 * team whose own finish it gets. */
export function createWeaponInstance(
  weapon: number,
  creator: string,
  loadout?: AgentTeam,
): WeaponInstance {
  return Object.freeze({
    serial: ++serial,
    weapon,
    creator,
    skin: Object.freeze(
      loadout ? { ...skinChoice(weapon, loadout) } : { id: "", wear: 0.01, seed: 1 },
    ),
  });
}
export function weaponInstanceName(instance: WeaponInstance) {
  const finish = instance.skin.id ? skinName(instance.skin.id) : "";
  return weapons[instance.weapon].name + (finish ? ` | ${finish}` : "");
}

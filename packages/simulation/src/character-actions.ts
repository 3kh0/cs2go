export type CharacterAction = "shoot" | "reload" | "draw";
// worldmodel Weapon Shoot enters at 0 s, worldmodel_gun Reload at 0.2 s and Deploy at 0.1 s; each leaves to Off over 0.2 s
const enter: Record<CharacterAction, number> = { shoot: 0, reload: 0.2, draw: 0.1 };
export const characterActionRelease = 0.2;

export function characterActionWeight(action: CharacterAction, elapsed: number, duration: number) {
  if (!(elapsed >= 0) || !(elapsed < duration + characterActionRelease)) return 0;
  const blend = enter[action],
    entered = blend > 0 ? Math.min(1, Math.min(elapsed, duration) / blend) : 1;
  return elapsed < duration
    ? entered
    : entered * Math.max(0, 1 - (elapsed - duration) / characterActionRelease);
}

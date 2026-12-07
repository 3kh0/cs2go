import type { PlayerAnimation } from "@cs2go/protocol";
type Air = Pick<PlayerAnimation, "air" | "fall" | "land" | "height" | "spring" | "cut">;
const advance = (a: PlayerAnimation, by: number): Air =>
  a.air === 0
    ? { air: 0 }
    : { ...air(a), ...(a.land == null ? { air: a.air + by } : { land: a.land + by }) };
const air = (a: PlayerAnimation): Air => ({
  air: a.air,
  fall: a.fall,
  land: a.land,
  height: a.height,
  spring: a.spring,
  cut: a.cut,
});
// b's touchdown or takeoff age places the transition inside the interval;
// continuous height and spring values interpolate only within one flight
function interpolateAir(a: PlayerAnimation, b: PlayerAnimation, t: number, seconds: number): Air {
  if (t >= 1) return air(b);
  const back = (1 - t) * seconds;
  const mix = (state: Air): Air =>
    a.air > 0 && a.fall === b.fall && b.air >= a.air - 1e-6
      ? {
          ...state,
          height: (a.height ?? 0) + ((b.height ?? 0) - (a.height ?? 0)) * t,
          spring: (a.spring ?? 50) + ((b.spring ?? 50) - (a.spring ?? 50)) * t,
        }
      : state;
  if (b.air > 0 && b.land == null)
    return b.air - back > 0 ? mix({ ...air(b), air: b.air - back }) : advance(a, t * seconds);
  if (b.air > 0) {
    const land = b.land! - back;
    if (land >= 0) return mix({ ...air(b), land });
    if (b.air + land > 0) return mix({ ...air(b), air: b.air + land, land: null, cut: false });
    return advance(a, t * seconds);
  }
  return advance(a, t * seconds);
}
/** Evaluate replicated clocks at the same delayed time as the actor transform.
 * A newer action's age identifies its start within the snapshot interval. */
export function interpolateCharacterClock(
  a: PlayerAnimation,
  b: PlayerAnimation,
  t: number,
  seconds: number,
): PlayerAnimation {
  const age = (previous: number | null, next: number | null) => {
    if (t >= 1) return next;
    if (next !== null && (previous === null || next < previous)) {
      const elapsed = next - (1 - t) * seconds;
      return elapsed >= 0 ? elapsed : previous === null ? null : previous + t * seconds;
    }
    return previous === null
      ? null
      : next === null
        ? previous + t * seconds
        : previous + (next - previous) * t;
  };
  return {
    plant: (a.plant ?? 0) + ((b.plant ?? 0) - (a.plant ?? 0)) * t,
    phase: (a.phase + ((b.phase - a.phase + 1) % 1) * t) % 1,
    ...interpolateAir(a, b, t, seconds),
    shot: age(a.shot, b.shot),
    draw: age(a.draw, b.draw),
    reload: age(a.reload, b.reload),
  };
}
